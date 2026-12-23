SET LOCAL lock_timeout = '5s';
CREATE TABLE piece_practices (
    piece_id UUID NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
    practiced_on DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (piece_id, practiced_on)
);
