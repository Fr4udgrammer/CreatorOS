INSERT INTO tenants (id, name, slug)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'CreatorOS Workspace',
  'default'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO channels (id, tenant_id, name, language, niche, audience)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000001',
  'Future Explained (development channel)',
  'en',
  'Technology, science and business explainers',
  'Curious English-speaking adults'
)
ON CONFLICT (id) DO NOTHING;
