package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// defaultSessionTTL is 2160h, the same default as Dined's AUTH_SESSION_TTL.
// Shorter SESSION_TTL values, including the retired 12h setting, are raised
// to this floor so leftover configuration cannot end sessions early.
const defaultSessionTTL = 90 * 24 * time.Hour

type Config struct {
	ListenHost     string
	Port           string
	AppEnv         string
	DatabaseURL    string
	AssetRoot      string
	MaxUploadBytes int64
	AllowedOrigin  string
	AuthMode       string
	DevUserEmail   string
	FrontendURL    string
	GoogleClientID string
	GoogleSecret   string
	GoogleRedirect string
	AllowedEmails  []string
	SessionTTL     time.Duration
	// TrustedProxyCIDRs may supply X-Forwarded-For; empty trusts only the socket peer.
	TrustedProxyCIDRs []netip.Prefix
	// MetricsAddr is the internal Prometheus listener; "off" disables it.
	MetricsAddr string
}

func Load() (Config, error) {
	databaseURL, err := LoadDatabaseURL()
	if err != nil {
		return Config{}, err
	}
	googleClientID, err := getEnvOrFile("AUTH_GOOGLE_CLIENT_ID")
	if err != nil {
		return Config{}, err
	}
	googleSecret, err := getEnvOrFile("AUTH_GOOGLE_CLIENT_SECRET")
	if err != nil {
		return Config{}, err
	}
	trustedProxies, err := parseTrustedProxyCIDRs(os.Getenv("TRUSTED_PROXY_CIDRS"))
	if err != nil {
		return Config{}, err
	}
	appEnv := value("APP_ENV", "development")
	allowedOrigin := strings.TrimSpace(os.Getenv("ALLOWED_ORIGIN"))
	if allowedOrigin == "" {
		allowedOrigin = strings.TrimSpace(os.Getenv("ALLOWED_ORIGINS"))
	}
	frontendURL := strings.TrimSpace(os.Getenv("FRONTEND_URL"))
	if appEnv != "production" {
		if allowedOrigin == "" {
			allowedOrigin = "http://localhost:4200"
		}
		if frontendURL == "" {
			frontendURL = "http://localhost:4200"
		}
	}
	cfg := Config{
		ListenHost:     value("LISTEN_HOST", defaultListenHost(appEnv)),
		Port:           value("PORT", "8080"),
		AppEnv:         appEnv,
		DatabaseURL:    databaseURL,
		AssetRoot:      value("ASSET_ROOT", ".local/noted-assets"),
		MaxUploadBytes: 50 << 20,
		AllowedOrigin:  allowedOrigin,
		AuthMode:       value("AUTH_MODE", "development"),
		DevUserEmail:   NormalizeEmail(value("DEV_USER_EMAIL", "learner@noted.local")),
		FrontendURL:    frontendURL,
		GoogleClientID: googleClientID,
		GoogleSecret:   googleSecret,
		GoogleRedirect: strings.TrimSpace(os.Getenv("AUTH_GOOGLE_REDIRECT_URL")),
		AllowedEmails:  normalizeEmails(parseCSV(os.Getenv("AUTH_GOOGLE_ALLOWED_EMAILS"))),
		SessionTTL:     defaultSessionTTL,
		MetricsAddr:    value("METRICS_ADDR", net.JoinHostPort(defaultListenHost(appEnv), "9464")),

		TrustedProxyCIDRs: trustedProxies,
	}
	if cfg.MetricsAddr, err = validateMetricsAddr(cfg.MetricsAddr); err != nil {
		return Config{}, err
	}
	if raw := os.Getenv("MAX_UPLOAD_BYTES"); raw != "" {
		size, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || size < 1024 {
			return Config{}, fmt.Errorf("MAX_UPLOAD_BYTES must be an integer of at least 1024")
		}
		cfg.MaxUploadBytes = size
	}
	if raw := strings.TrimSpace(os.Getenv("SESSION_TTL")); raw != "" {
		duration, err := time.ParseDuration(raw)
		if err != nil || duration <= 0 {
			return Config{}, errors.New("SESSION_TTL must be a positive duration")
		}
		if duration < defaultSessionTTL {
			slog.Warn("raising SESSION_TTL to the 90-day minimum", "configured", duration.String())
			duration = defaultSessionTTL
		}
		cfg.SessionTTL = duration
	}
	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// defaultListenHost keeps non-production servers, whose development authentication
// trusts every request, on loopback. Production containers listen on all interfaces.
// The metrics listener's default host follows the same rule.
func defaultListenHost(appEnv string) string {
	if appEnv == "production" {
		return ""
	}
	return "127.0.0.1"
}

func LoadDatabaseURL() (string, error) {
	databaseURL, err := getEnvOrFile("DATABASE_URL")
	if err != nil {
		return "", err
	}
	if databaseURL == "" {
		databaseURL = "postgres://noted:noted@localhost:5434/noted?sslmode=disable" // #nosec G101 -- Documented local Compose credentials; production supplies DATABASE_URL or its secret file.
	}
	return databaseURL, nil
}

func (c Config) Validate() error {
	if c.DatabaseURL == "" {
		return errors.New("DATABASE_URL is required")
	}
	if c.AppEnv != "development" && c.AppEnv != "test" && c.AppEnv != "production" {
		return fmt.Errorf("unsupported APP_ENV %q", c.AppEnv)
	}
	if c.AuthMode == "development" {
		if c.AppEnv == "production" {
			return errors.New("development authentication is forbidden in production")
		}
		if c.DevUserEmail == "" || !strings.Contains(c.DevUserEmail, "@") {
			return errors.New("DEV_USER_EMAIL must be a valid email address")
		}
		return c.validateBrowserURLs()
	}
	if c.AuthMode != "google" {
		return fmt.Errorf("unsupported AUTH_MODE %q", c.AuthMode)
	}
	if c.GoogleClientID == "" || c.GoogleSecret == "" || c.GoogleRedirect == "" ||
		len(c.AllowedEmails) == 0 {
		return errors.New("google authentication requires client ID, secret, redirect URL, and allowed emails")
	}
	if err := validateAbsoluteURL("AUTH_GOOGLE_REDIRECT_URL", c.GoogleRedirect, c.AppEnv == "production"); err != nil {
		return err
	}
	if err := c.validateBrowserURLs(); err != nil {
		return err
	}
	for _, email := range c.AllowedEmails {
		if !strings.Contains(email, "@") || strings.ContainsAny(email, "\r\n") {
			return fmt.Errorf("AUTH_GOOGLE_ALLOWED_EMAILS contains invalid email %q", email)
		}
	}
	return nil
}

func (c Config) validateBrowserURLs() error {
	production := c.AppEnv == "production"
	if production && strings.TrimSpace(c.AllowedOrigin) == "" {
		return errors.New("ALLOWED_ORIGIN must be configured in production")
	}
	if err := validateOrigin("ALLOWED_ORIGIN", c.AllowedOrigin, production); err != nil {
		return err
	}
	if production && strings.TrimSpace(c.FrontendURL) == "" {
		return errors.New("FRONTEND_URL must be configured in production")
	}
	return validateAbsoluteURL("FRONTEND_URL", c.FrontendURL, production)
}

func getEnvOrFile(name string) (string, error) {
	if value := os.Getenv(name); value != "" {
		return strings.TrimSpace(value), nil
	}
	path := os.Getenv(name + "_FILE")
	if path == "" {
		return "", nil
	}
	data, err := os.ReadFile(path) // #nosec G304 G703 -- Operator-provided *_FILE secret path, never an HTTP input.
	if err != nil {
		return "", fmt.Errorf("config: reading %s_FILE (%s): %w", name, path, err)
	}
	value := strings.TrimSpace(string(data))
	if value == "" {
		return "", fmt.Errorf("config: %s_FILE (%s) is empty", name, path)
	}
	return value, nil
}

func value(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func parseCSV(value string) []string {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return strings.Split(value, ",")
}

func normalizeEmails(values []string) []string {
	result := make([]string, 0, len(values))
	seen := map[string]struct{}{}
	for _, value := range values {
		email := NormalizeEmail(value)
		if email == "" {
			continue
		}
		if _, exists := seen[email]; exists {
			continue
		}
		seen[email] = struct{}{}
		result = append(result, email)
	}
	return result
}

// NormalizeEmail returns the address used for account and allowlist comparisons.
func NormalizeEmail(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

func validateAbsoluteURL(name, value string, requireHTTPS bool) error {
	parsed, err := url.Parse(value)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return fmt.Errorf("%s must be an absolute URL", name)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("%s must use HTTP or HTTPS", name)
	}
	if requireHTTPS && parsed.Scheme != "https" {
		return fmt.Errorf("%s must use HTTPS in production", name)
	}
	if requireHTTPS && isLocalHostname(parsed.Hostname()) {
		return fmt.Errorf("%s must not use a local address in production", name)
	}
	return nil
}

func validateOrigin(name, value string, requireHTTPS bool) error {
	if err := validateAbsoluteURL(name, value, requireHTTPS); err != nil {
		return err
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return fmt.Errorf("%s must be an absolute URL", name)
	}
	if parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" {
		return fmt.Errorf("%s must contain only scheme and host", name)
	}
	return nil
}

func isLocalHostname(hostname string) bool {
	hostname = strings.ToLower(strings.TrimSuffix(hostname, "."))
	if hostname == "localhost" || strings.HasSuffix(hostname, ".localhost") {
		return true
	}
	ip := net.ParseIP(hostname)
	return ip != nil && (ip.IsLoopback() || ip.IsUnspecified())
}

// parseTrustedProxyCIDRs accepts explicit networks, never hostnames or bare IPs.
func parseTrustedProxyCIDRs(raw string) ([]netip.Prefix, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	var prefixes []netip.Prefix
	for _, entry := range strings.Split(raw, ",") {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(entry))
		if err != nil {
			return nil, fmt.Errorf("TRUSTED_PROXY_CIDRS contains invalid CIDR %q", strings.TrimSpace(entry))
		}
		// Use the same IPv4 representation as socket peers and forwarded addresses.
		if prefix.Addr().Is4In6() {
			if prefix.Bits() < 96 {
				return nil, fmt.Errorf("TRUSTED_PROXY_CIDRS mapped IPv4 CIDR %q must stay within ::ffff:0:0/96", strings.TrimSpace(entry))
			}
			prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
		}
		if prefix.Bits() == 0 {
			return nil, fmt.Errorf("TRUSTED_PROXY_CIDRS CIDR %q would trust every peer", strings.TrimSpace(entry))
		}
		prefixes = append(prefixes, prefix.Masked())
	}
	return prefixes, nil
}
