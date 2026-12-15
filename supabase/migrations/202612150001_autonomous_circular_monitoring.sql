-- Autonomous Admission Circular Monitoring & Publishing Schema
-- Apply in Supabase SQL Editor or via Supabase CLI before enabling DB sync.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at_timestamp()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Structured University Discovery & Monitoring Registry
create table if not exists public.monitored_universities (
  slug text primary key,
  name text not null,
  short_name text not null,
  institution_type text not null default 'Public',
  conducts_admission_test boolean not null default true,
  exclusion_reason text,
  website_url text,
  admission_portal_url text,
  notice_board_urls jsonb not null default '[]'::jsonb,
  allowed_domains jsonb not null default '[]'::jsonb,
  discovery_source text not null default 'seed',
  verification_status text not null default 'verified',
  monitoring_enabled boolean not null default true,
  logo_filename text,
  last_scanned_at timestamptz,
  last_success_at timestamptz,
  last_status text not null default 'pending',
  last_error text,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_monitored_universities_active
  on public.monitored_universities (conducts_admission_test, monitoring_enabled);

drop trigger if exists trg_monitored_universities_updated_at on public.monitored_universities;
create trigger trg_monitored_universities_updated_at
  before update on public.monitored_universities
  for each row execute function public.set_updated_at_timestamp();

-- 2. Circular Documents, PDF Hashes, OCR Telemetry & Validation Audit Trail
create table if not exists public.circular_documents (
  id uuid primary key default gen_random_uuid(),
  university_slug text not null references public.monitored_universities(slug) on delete cascade,
  source_url text not null,
  document_type text not null check (document_type in ('pdf', 'html')),
  content_hash text not null,
  etag text,
  last_modified text,
  http_status integer,
  file_size_bytes integer,
  page_count integer,
  is_scanned_pdf boolean not null default false,
  ocr_method text not null default 'digital',
  title text,
  revision_number integer not null default 1 check (revision_number >= 1),
  previous_hash text,
  extracted_payload jsonb not null default '{}'::jsonb,
  confidence_score numeric(4,3) not null default 0 check (confidence_score >= 0 and confidence_score <= 1),
  validation_status text not null default 'pending' check (validation_status in ('published', 'unchanged', 'needs_review', 'rejected', 'pending')),
  validation_errors jsonb not null default '[]'::jsonb,
  detected_at timestamptz not null default now(),
  processed_at timestamptz not null default now(),
  constraint uq_circular_doc_hash unique (university_slug, source_url, content_hash)
);

create index if not exists idx_circular_documents_uni_detected
  on public.circular_documents (university_slug, detected_at desc);

create index if not exists idx_circular_documents_validation_status
  on public.circular_documents (validation_status, processed_at desc);

-- 3. Published Admission Boxes / Exam Records (Authoritative + Extended Circular Fields)
create table if not exists public.admission_records (
  id text primary key,
  university_slug text references public.monitored_universities(slug) on delete set null,
  university_name text not null,
  university_short_name text not null,
  unit text not null,
  cycle text not null default '',
  admission_type text not null,
  application_open_date text,
  application_deadline text,
  exam_date text,
  exam_time text,
  exam_location text,
  official_url text not null,
  circular_pdf_url text,
  application_fee text,
  status text,
  notes text,
  date_changed boolean not null default false,
  previous_exam_date text,
  requirements text,
  previous_requirements text,
  requirements_changed boolean not null default false,
  requirements_status text,
  requirements_source text,
  requirements_by_group jsonb not null default '{}'::jsonb,
  gpa_requirements jsonb not null default '{}'::jsonb,
  subject_eligibility text,
  marks_distribution text,
  syllabus text,
  application_instructions text,
  required_documents text,
  special_conditions text,
  confidence_score numeric(4,3),
  source_document_hash text,
  revision_number integer not null default 1 check (revision_number >= 1),
  revision_history jsonb not null default '[]'::jsonb,
  is_published boolean not null default true,
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_admission_records_uni_unit_cycle unique (university_name, unit, cycle)
);

create index if not exists idx_admission_records_published
  on public.admission_records (is_published, exam_date);

drop trigger if exists trg_admission_records_updated_at on public.admission_records;
create trigger trg_admission_records_updated_at
  before update on public.admission_records
  for each row execute function public.set_updated_at_timestamp();

-- 4. Notices & Circular Announcements
create table if not exists public.admission_notices (
  id text primary key,
  university text not null,
  university_slug text,
  title text not null,
  notice_date text,
  url text not null,
  source text,
  source_url text,
  notice_board_url text,
  summary text,
  important boolean not null default false,
  notify boolean not null default true,
  generated_by text,
  content_hash text,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_admission_notices_date
  on public.admission_notices (is_published, notice_date desc);

drop trigger if exists trg_admission_notices_updated_at on public.admission_notices;
create trigger trg_admission_notices_updated_at
  before update on public.admission_notices
  for each row execute function public.set_updated_at_timestamp();

-- 5. Daily Autonomous Monitoring Run Telemetry
create table if not exists public.monitoring_runs (
  id uuid primary key default gen_random_uuid(),
  run_key text unique not null,
  mode text not null default 'full',
  timezone text not null default 'Asia/Dhaka',
  status text not null check (status in ('ok', 'partial', 'failed', 'running')),
  total_monitored_universities integer not null default 0,
  successfully_scanned_universities integer not null default 0,
  failed_scans integer not null default 0,
  newly_detected_circulars integer not null default 0,
  auto_published_boxes integer not null default 0,
  updated_circulars integer not null default 0,
  held_for_review integer not null default 0,
  newly_discovered_universities integer not null default 0,
  excluded_non_test_universities integer not null default 0,
  ocr_pages_processed integer not null default 0,
  duration_sec numeric(10,2) not null default 0,
  started_at timestamptz not null,
  completed_at timestamptz,
  last_successful_scan_at timestamptz,
  recent_errors jsonb not null default '[]'::jsonb,
  source_health jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_monitoring_runs_started_at
  on public.monitoring_runs (started_at desc);

-- Row-Level Security (public read of published records/telemetry; service role writes only)
alter table public.monitored_universities enable row level security;
alter table public.circular_documents enable row level security;
alter table public.admission_records enable row level security;
alter table public.admission_notices enable row level security;
alter table public.monitoring_runs enable row level security;

drop policy if exists "Public read monitored universities" on public.monitored_universities;
create policy "Public read monitored universities"
  on public.monitored_universities for select
  using (conducts_admission_test = true and monitoring_enabled = true);

drop policy if exists "Public read published admission records" on public.admission_records;
create policy "Public read published admission records"
  on public.admission_records for select
  using (is_published = true);

drop policy if exists "Public read published notices" on public.admission_notices;
create policy "Public read published notices"
  on public.admission_notices for select
  using (is_published = true);

drop policy if exists "Public read monitoring runs" on public.monitoring_runs;
create policy "Public read monitoring runs"
  on public.monitoring_runs for select
  using (true);

-- Note: circular_documents has no public anon policy so unverified/draft/error payloads remain private to service_role.
