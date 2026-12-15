-- Migration: Unit Isolation, Structured Schedule Statuses, Field Provenance & Manual Override Protection
-- Apply in Supabase SQL Editor or via Supabase CLI. Do NOT execute directly from automated builds.

alter table public.admission_records
  add column if not exists canonical_unit_key text,
  add column if not exists admit_card_date text,
  add column if not exists exam_date_start text,
  add column if not exists exam_date_end text,
  add column if not exists exam_date_status text check (exam_date_status is null or exam_date_status in ('confirmed', 'tentative', 'postponed', 'rescheduled', 'cancelled')),
  add column if not exists exam_date_type text check (exam_date_type is null or exam_date_type in ('exact', 'range', 'preliminary', 'final', 'written', 'mcq')),
  add column if not exists exam_shift text,
  add column if not exists document_title text,
  add column if not exists publication_date text,
  add column if not exists evidence_page_number integer,
  add column if not exists ocr_method text,
  add column if not exists field_provenance jsonb not null default '{}'::jsonb,
  add column if not exists manual_overrides jsonb not null default '{}'::jsonb;

create index if not exists idx_admission_records_canonical_unit_cycle
  on public.admission_records (university_short_name, canonical_unit_key, cycle);

alter table public.monitoring_runs
  add column if not exists unit_completeness jsonb not null default '[]'::jsonb;
