package app

import "time"

type User struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
}

type PDF struct {
	OriginalFilename string    `json:"originalFilename"`
	SizeBytes        int64     `json:"sizeBytes"`
	ChecksumSHA256   string    `json:"checksumSha256"`
	PageCount        int       `json:"pageCount"`
	UploadedAt       time.Time `json:"uploadedAt"`
	ContentURL       string    `json:"contentUrl"`
}

type Piece struct {
	Opus         string    `json:"opus"`
	MusicKey     string    `json:"musicKey"`
	ID           string    `json:"id"`
	Title        string    `json:"title"`
	Composer     string    `json:"composer"`
	Favorite     bool      `json:"favorite"`
	Status       string    `json:"status"`
	SourceURL    string    `json:"sourceUrl"`
	ListeningURL string    `json:"listeningUrl"`
	Notes        string    `json:"notes"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
	PDF          *PDF      `json:"pdf"`
	// LastPlayedAt is when the reader last saved this piece's state; nil if it
	// was never opened.
	LastPlayedAt *time.Time `json:"lastPlayedAt"`
	// Aliases are other names the piece is known by, such as "Moonlight
	// Sonata". Search finds them; the library rows do not show them.
	Aliases string `json:"aliases"`
}

// PieceSummary is a library row without the notes, for GET /api/pieces/?fields=summary.
// The library loads every piece once as summaries and filters them in the browser,
// so SearchText, the stored folded title, composer, aliases and notes, stands in
// for the notes there. GET /api/pieces/{id}/ has the whole piece.
type PieceSummary struct {
	PracticeCount int         `json:"practiceCount"`
	PracticeDays  []string    `json:"practiceDays"`
	LastPage      *int        `json:"lastPage,omitempty"`
	Appearance    *Appearance `json:"appearance,omitempty"`
	Opus          string      `json:"opus,omitempty"`
	MusicKey      string      `json:"musicKey,omitempty"`
	ID            string      `json:"id"`
	Title         string      `json:"title"`
	Composer      string      `json:"composer"`
	Aliases       string      `json:"aliases"`
	Favorite      bool        `json:"favorite"`
	Status        string      `json:"status"`
	ListeningURL  string      `json:"listeningUrl"`
	PDF           *SummaryPDF `json:"pdf"`
	LastPlayedAt  *time.Time  `json:"lastPlayedAt"`
	CreatedAt     time.Time   `json:"createdAt"`
	SearchText    string      `json:"searchText"`
}

// SummaryPDF is as much of a piece's PDF as a library row needs.
type SummaryPDF struct {
	PageCount  int    `json:"pageCount"`
	ContentURL string `json:"contentUrl"`
}

type PieceInput struct {
	// Set from details only, like aliases; preparation preserves the saved values.
	Opus     string `json:"opus,omitempty"`
	MusicKey string `json:"musicKey,omitempty"`
	Title    string `json:"title"`
	Composer string `json:"composer"`
	Favorite bool   `json:"favorite"`
	// Status is optional on create: absent defaults to playing, while an explicit
	// empty status is rejected. Import drafts cannot set it, so finalizing one
	// leaves the piece's status as it was.
	Status       *string `json:"status,omitempty"`
	SourceURL    string  `json:"sourceUrl"`
	ListeningURL string  `json:"listeningUrl"`
	Notes        string  `json:"notes"`
	// Aliases are set from the library only, like Status: an import draft
	// cannot set them, and finalizing one keeps the piece's aliases.
	Aliases string `json:"aliases,omitempty"`
}

type PiecePatch struct {
	Opus         *string `json:"opus"`
	MusicKey     *string `json:"musicKey"`
	Title        *string `json:"title"`
	Composer     *string `json:"composer"`
	Favorite     *bool   `json:"favorite"`
	Status       *string `json:"status"`
	SourceURL    *string `json:"sourceUrl"`
	ListeningURL *string `json:"listeningUrl"`
	Notes        *string `json:"notes"`
	Aliases      *string `json:"aliases"`
}

// ListOptions narrow and order the library. Every word of Query must appear,
// folded, in the piece's title, composer, aliases or notes. A nil Favorite or
// Statuses does not filter; Sort is one of the library sorts (see ParseSort).
type ListOptions struct {
	Query    string
	Favorite *bool
	Statuses []string
	Sort     string
}

// Piece statuses. The library's default view shows Learning and Playing.
const (
	StatusLearning = "learning"
	StatusPlaying  = "playing"
	StatusShelved  = "shelved"
)

// Library sorts. Recently played and Fresh order by the reader state's last
// save; Fresh puts never-played pieces first, then the longest unplayed.
const (
	SortTitle    = "title"
	SortComposer = "composer"
	SortRecent   = "recent"
	SortAdded    = "added"
	SortFresh    = "fresh"
)

// Preferences are per-user settings that follow the user across devices.
type Preferences struct {
	// LibraryFilter is the library filter the user last chose: current
	// (Learning and Playing), all, favorites, learning, playing or shelved.
	LibraryFilter string `json:"libraryFilter"`
	// LibrarySort is the library sort the user last chose; new users get title.
	LibrarySort string `json:"librarySort"`
}

// PreferencesPatch changes only the preferences it sets, so saving the filter
// never overwrites a sort chosen meanwhile on another device, and vice versa.
type PreferencesPatch struct {
	LibraryFilter *string `json:"libraryFilter"`
	LibrarySort   *string `json:"librarySort"`
}

type ReaderState struct {
	PieceID           string    `json:"pieceId"`
	PDFChecksumSHA256 string    `json:"pdfChecksumSha256"`
	Mode              string    `json:"mode"`
	LastPage          int       `json:"lastPage"`
	ScrollPosition    float64   `json:"scrollPosition"`
	Zoom              float64   `json:"zoom"`
	ScrollSpeed       float64   `json:"scrollSpeed"`
	ScrollPaused      bool      `json:"scrollPaused"`
	UpdatedAt         time.Time `json:"updatedAt"`
}
