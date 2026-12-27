package app

import (
	"bytes"
	"context"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"
	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/types"
	"golang.org/x/image/ccitt"
)

func ValidateImportBytes(data []byte) (string, int, int, int, error) {
	if len(data) == 0 {
		return "", 0, 0, 0, invalid("source must contain a PDF, JPEG or PNG")
	}
	if bytes.HasPrefix(data, []byte("%PDF-")) {
		// Validation uses pdfcpu's built-in settings and core fonts only, with no
		// user config directory, so the API can run with a read-only home.
		conf, err := api.LoadConfiguration(api.ConfigurationOptions{Mode: api.ConfigurationModeStateless})
		if err != nil {
			return "", 0, 0, 0, err
		}
		conf.ValidationMode = model.ValidationRelaxed
		parsed, err := api.ReadAndValidate(context.Background(), bytes.NewReader(data), conf)
		if err != nil {
			// pdfcpu's reason names its internals; keep it for the log only.
			return "", 0, 0, 0, &ValidationError{Message: "PDF must be readable and unencrypted", Cause: err}
		}
		if parsed.Encrypt != nil {
			return "", 0, 0, 0, invalid("PDF must be unencrypted; export an unlocked copy first")
		}
		for _, entry := range parsed.Table {
			sd, ok := entry.Object.(types.StreamDict)
			if !ok || !sd.HasSoleFilterNamed("CCITTFaxDecode") {
				continue
			}
			w, h := sd.IntEntry("Width"), sd.IntEntry("Height")
			if w == nil || h == nil || *w <= 0 || *h <= 0 || int64(*w)*int64(*h) > 100000000 {
				return "", 0, 0, 0, invalid("PDF image must have supported dimensions")
			}
			params := sd.FilterPipeline[0].DecodeParms
			k := params.IntEntry("K")
			if k != nil && *k < 0 {
				columns, rows := 1728, *h
				if value := params.IntEntry("Columns"); value != nil {
					columns = *value
				}
				if value := params.IntEntry("Rows"); value != nil && *value != 0 {
					rows = *value
				}
				if columns <= 0 || rows <= 0 || columns > 100000000/rows {
					return "", 0, 0, 0, invalid("PDF CCITT image must have supported decoding dimensions")
				}
				options := &ccitt.Options{}
				if align := params.BooleanEntry("EncodedByteAlign"); align != nil {
					options.Align = *align
				}
				want := int64((columns+7)/8) * int64(rows)
				n, decodeErr := io.Copy(io.Discard, io.LimitReader(ccitt.NewReader(bytes.NewReader(sd.Raw), ccitt.MSB, ccitt.Group4, columns, rows, options), want+1))
				if decodeErr != nil || n != want {
					return "", 0, 0, 0, invalid("PDF must contain complete CCITT image data")
				}
			}
		}
		count := parsed.PageCount
		if count < 1 || count > 10000 {
			return "", 0, 0, 0, invalid("PDF must contain between 1 and 10000 pages")
		}
		return "application/pdf", count, 0, 0, nil
	}
	mime := http.DetectContentType(data)
	if mime != "image/jpeg" && mime != "image/png" {
		return "", 0, 0, 0, invalid("source must be PDF, JPEG or PNG; export HEIC photos as JPEG first")
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 20000000 {
		return "", 0, 0, 0, invalid("photo must be readable and at most 20 megapixels")
	}
	// Decode as well: a valid header does not prove the image data is complete.
	if _, _, err = image.Decode(bytes.NewReader(data)); err != nil {
		return "", 0, 0, 0, invalid("photo must contain complete image data")
	}
	return mime, 1, cfg.Width, cfg.Height, nil
}
func ValidateIMSLP(value string) error {
	if value == "" {
		return nil
	}
	u, err := url.Parse(value)
	if err != nil || u.Scheme != "https" || (u.Host != "imslp.org" && u.Host != "www.imslp.org") || u.User != nil || !strings.HasPrefix(u.Path, "/wiki/") || len(value) > 2000 {
		return invalid("IMSLP link must be an HTTPS work link on imslp.org/wiki/")
	}
	return nil
}

// Keep in sync with needsGeometry in processing-algorithms.ts. A quarter
// turn changes only the page dictionary and does not require a new canvas.
func needsGeometry(p PageEdit) bool {
	for _, m := range p.Margins {
		if m != 0 {
			return true
		}
	}
	return p.FitEdges || p.Angle != 0 || p.X != 0 || p.Y != 0 ||
		(p.Scale != 0 && p.Scale != 1) || len(p.Crop) != 0 || p.OutputWidth != 0 || p.OutputHeight != 0
}

func reworkedPages(manifest EditManifest, sources []ImportAsset) int {
	photos := make(map[string]bool)
	for _, source := range sources {
		if source.MIME != "application/pdf" {
			photos[source.ID] = true
		}
	}
	count := 0
	for _, page := range manifest.Pages {
		if photos[page.SourceID] || needsGeometry(page) {
			count++
		}
	}
	return count
}

func validateManifest(manifest EditManifest, sources []ImportAsset, allowEmpty bool) error {
	if manifest.Version != 1 || len(manifest.Pages) > MaxPreparedPages || (!allowEmpty && len(manifest.Pages) == 0) {
		return invalid("manifest must contain 1 to %d pages and version 1", MaxPreparedPages)
	}
	if reworkedPages(manifest, sources) > MaxReworkedPages {
		return invalid("a score can contain up to %d photos and adjusted PDF pages combined", MaxReworkedPages)
	}
	assets := map[string]ImportAsset{}
	for _, a := range sources {
		assets[a.ID] = a
	}
	seen := map[string]bool{}
	for _, p := range manifest.Pages {
		if _, err := uuid.Parse(p.ID); err != nil || seen[p.ID] {
			return invalid("pages must have unique UUID identifiers")
		}
		seen[p.ID] = true
		a, ok := assets[p.SourceID]
		if !ok || p.Page < 0 || p.Page >= a.PageCount {
			return invalid("page must refer to a source in this draft")
		}
		if math.IsNaN(p.Angle) || math.IsInf(p.Angle, 0) || math.Abs(p.Angle) > 10 || p.Rotation%90 != 0 || p.Rotation < 0 || p.Rotation > 270 || p.Scale < 0 || p.Scale > 3 || math.Abs(p.X) > 1 || math.Abs(p.Y) > 1 {
			return invalid("page adjustment must be within supported bounds")
		}
		if (p.OutputWidth != 0 || p.OutputHeight != 0) && (p.OutputWidth < 36 || p.OutputWidth > 14400 || p.OutputHeight < 36 || p.OutputHeight > 14400 || math.IsNaN(p.OutputWidth) || math.IsNaN(p.OutputHeight)) {
			return invalid("output canvas must have two dimensions between 36 and 14400 PDF points")
		}
		if len(p.Crop) > 0 && (len(p.Crop) != 4 || !unitValues(p.Crop) || p.Crop[2]-p.Crop[0] < .05 || p.Crop[3]-p.Crop[1] < .05) {
			return invalid("crop must have four normalized edges enclosing an area")
		}
		if len(p.Margins) > 0 {
			if len(p.Margins) != 4 {
				return invalid("margins must contain top, right, bottom and left")
			}
			for _, margin := range p.Margins {
				if math.IsNaN(margin) || math.IsInf(margin, 0) || margin < 0 || margin > 142 {
					return invalid("margins must be between zero and 50 millimetres")
				}
			}
		}
		if p.PaperCleanupStrength != nil && (math.IsNaN(*p.PaperCleanupStrength) || math.IsInf(*p.PaperCleanupStrength, 0) || *p.PaperCleanupStrength < 0 || *p.PaperCleanupStrength > 1) {
			return invalid("paper cleanup strength must be between zero and one")
		}
		if (p.PaperCleanup || p.PaperCleanupStrength != nil) && a.MIME == "application/pdf" {
			return invalid("paper cleanup is available for photos only")
		}
		if len(p.Corners) > 0 {
			if a.MIME == "application/pdf" || len(p.Corners) != 4 {
				return invalid("perspective corners must belong to a photo")
			}
			for _, c := range p.Corners {
				if len(c) != 2 || !unitValues(c) {
					return invalid("perspective corners must be normalized pairs")
				}
			}
			for i, c := range p.Corners {
				d, e := p.Corners[(i+1)%4], p.Corners[(i+2)%4]
				if (d[0]-c[0])*(e[1]-d[1])-(d[1]-c[1])*(e[0]-d[0]) <= .0001 {
					return invalid("perspective corners must form a clockwise convex page")
				}
			}
		}
	}
	return nil
}
func unitValues(v []float64) bool {
	for _, n := range v {
		if math.IsNaN(n) || math.IsInf(n, 0) || n < 0 || n > 1 {
			return false
		}
	}
	return true
}
