CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  content_type text NOT NULL CHECK (content_type = 'application/pdf'),
  byte_size integer NOT NULL CHECK (byte_size > 0),
  sha256 text NOT NULL,
  object_key text NOT NULL UNIQUE,
  multipart_upload_id text NOT NULL,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'queued', 'processing', 'ready', 'failed', 'deleting')),
  version integer NOT NULL CHECK (version > 0),
  is_current boolean NOT NULL DEFAULT false,
  replaced_document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  page_count integer,
  processing_stage text,
  failure_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id, file_name, version)
);
CREATE INDEX IF NOT EXISTS documents_owner_status_idx ON documents(owner_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS documents_one_current_name_idx ON documents(owner_id, file_name) WHERE is_current;
CREATE INDEX IF NOT EXISTS documents_owner_sha_idx ON documents(owner_id, sha256);

CREATE TABLE IF NOT EXISTS document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_number integer NOT NULL CHECK (page_number > 0),
  chunk_index integer NOT NULL,
  content text NOT NULL,
  embedding vector(768),
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS chunks_owner_doc_idx ON document_chunks(owner_id, document_id);
CREATE INDEX IF NOT EXISTS chunks_search_idx ON document_chunks USING gin(search_vector);
DO $$
DECLARE embedding_type text;
BEGIN
  SELECT format_type(attribute.atttypid, attribute.atttypmod)
  INTO embedding_type
  FROM pg_attribute attribute
  WHERE attribute.attrelid = 'document_chunks'::regclass
    AND attribute.attname = 'embedding'
    AND NOT attribute.attisdropped;

  IF embedding_type = 'vector(1536)' THEN
    DROP INDEX IF EXISTS chunks_embedding_idx;
    ALTER TABLE document_chunks
      ALTER COLUMN embedding TYPE vector(768) USING NULL::vector(768);
    UPDATE documents
    SET status = 'failed',
        processing_stage = 'failed',
        failure_message = 'ViralLens now uses a local embedding model. Delete and re-upload this PDF to rebuild its search index.',
        updated_at = now()
    WHERE status = 'ready' AND is_current = true;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON document_chunks USING hnsw(embedding vector_cosine_ops) WHERE embedding IS NOT NULL;

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(owner_id, conversation_id, created_at);

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents FORCE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks FORCE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY documents_owner_policy ON documents USING (owner_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (owner_id = nullif(current_setting('app.user_id', true), '')::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY chunks_owner_policy ON document_chunks USING (owner_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (owner_id = nullif(current_setting('app.user_id', true), '')::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY conversations_owner_policy ON conversations USING (owner_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (owner_id = nullif(current_setting('app.user_id', true), '')::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY messages_owner_policy ON messages USING (owner_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (owner_id = nullif(current_setting('app.user_id', true), '')::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

