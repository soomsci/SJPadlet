-- POST-02. Keep the existing private bucket's file_size_limit (1MB) unchanged.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','audio/webm','audio/ogg','audio/mp4']
WHERE id = 'classroom-images';
-- audio/x-m4a is normalized to audio/mp4 before Storage upload.
CREATE UNIQUE INDEX IF NOT EXISTS attachments_one_audio_per_post_idx ON public.attachments(post_id)
WHERE post_id IS NOT NULL AND mime LIKE 'audio/%';
