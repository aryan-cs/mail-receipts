-- Approximate region/location from Cloudflare request.cf for open and click events.
ALTER TABLE open_events ADD COLUMN location TEXT;
ALTER TABLE clicks ADD COLUMN location TEXT;
