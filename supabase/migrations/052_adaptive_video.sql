-- Adaptive streaming for lesson video.
--
-- The uploaded MP4 in Storage stays the source of truth and the fallback. When
-- a streaming provider (Mux or Cloudflare Stream) is configured, a copy is sent
-- for transcoding into HLS renditions; these columns track that copy. A lesson
-- plays HLS once stream_status is 'ready', and the MP4 in every other case, so
-- a provider outage never takes a lesson offline.

ALTER TABLE video_assets ADD COLUMN IF NOT EXISTS stream_provider TEXT;
ALTER TABLE video_assets ADD COLUMN IF NOT EXISTS stream_asset_id TEXT;
ALTER TABLE video_assets ADD COLUMN IF NOT EXISTS stream_playback_id TEXT;
ALTER TABLE video_assets ADD COLUMN IF NOT EXISTS stream_hls_url TEXT;
ALTER TABLE video_assets ADD COLUMN IF NOT EXISTS stream_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE video_assets ADD COLUMN IF NOT EXISTS stream_error TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'video_assets_stream_provider_check') THEN
    ALTER TABLE video_assets ADD CONSTRAINT video_assets_stream_provider_check
      CHECK (stream_provider IS NULL OR stream_provider IN ('mux', 'cloudflare'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'video_assets_stream_status_check') THEN
    ALTER TABLE video_assets ADD CONSTRAINT video_assets_stream_status_check
      CHECK (stream_status IN ('none', 'processing', 'ready', 'errored'));
  END IF;
END $$;

-- Provider webhooks look rows up by the provider's asset id.
CREATE UNIQUE INDEX IF NOT EXISTS video_assets_stream_asset_idx
  ON video_assets (stream_provider, stream_asset_id) WHERE stream_asset_id IS NOT NULL;
