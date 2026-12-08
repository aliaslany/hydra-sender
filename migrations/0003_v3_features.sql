-- Migration 0003: Price-drop tracking columns and website/Telegram onboarding leads

ALTER TABLE sent_ads ADD COLUMN effective_price INTEGER;
ALTER TABLE sent_ads ADD COLUMN property_key TEXT;
ALTER TABLE sent_ads ADD COLUMN price_drop_pct INTEGER;
CREATE INDEX IF NOT EXISTS idx_sent_ads_propkey ON sent_ads(channel_id, property_key, discovered_at);

CREATE TABLE IF NOT EXISTS onboarding_leads (
    id TEXT PRIMARY KEY,
    telegram_id INTEGER,
    channel_chat_id TEXT,
    city_id TEXT,
    plan_id TEXT,
    contact_phone TEXT,
    source TEXT NOT NULL DEFAULT 'web',
    status TEXT NOT NULL DEFAULT 'NEW',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

INSERT OR IGNORE INTO schema_migrations (version) VALUES (3);
