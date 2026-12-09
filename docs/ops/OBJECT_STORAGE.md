# ExhibitTix — Production Object Storage Contract

## Purpose

ExhibitTix must not depend on container-local disk for production uploads. Production storage is S3-compatible object storage, while local filesystem storage remains available only for development.

The application already enforces this at startup: NODE_ENV=production requires STORAGE_PROVIDER=s3 and complete S3 credentials.

## Required production configuration

Set these values in the production secret/environment manager:

- STORAGE_PROVIDER=s3
- STORAGE_S3_REGION
- STORAGE_S3_BUCKET
- STORAGE_S3_ACCESS_KEY_ID
- STORAGE_S3_SECRET_ACCESS_KEY

Optional:

- STORAGE_S3_ENDPOINT for Cloudflare R2, MinIO, or another S3-compatible service.
- STORAGE_PUBLIC_BASE_URL when public assets should be served directly from a CDN/object-storage URL or when the frontend and API use different public origins. This must be a trusted configured URL, never derived from the incoming request Host header.
- STORAGE_S3_TIMEOUT_MS: how long one storage request may take before it is abandoned (default 15000). A request that fails to answer, or answers 5xx, is tried once more with a fresh signature before the upload, read or delete reports an error.

The staging Compose contract serves the frontend and API on separate hostnames. When no CDN override is supplied, it sets STORAGE_PUBLIC_BASE_URL to `https://${STAGING_API_HOST}/api/storage/public`, so browser asset requests go to the API host rather than the frontend host. Production deployments using separate frontend/API origins must likewise configure a trusted STORAGE_PUBLIC_BASE_URL. A same-origin deployment may use the relative API proxy path, provided its ingress routes `/api/storage` to the API service.

## What is verified in the repository

The request signing is AWS Signature Version 4, implemented in `server/src/lib/storage.ts`. `server/tests/s3Storage.test.ts` checks it against the two worked examples AWS publishes for S3 (GET Object and PUT Object), and runs upload, read and delete against a stand-in S3 endpoint that re-verifies each signature and payload hash. That is evidence the code is correct, not that a particular bucket, credential or endpoint works: the production gate in `PRODUCTION_READINESS_GATES.md` still needs an upload, read and delete exercised against the real bucket.

Never commit credentials or production .env files.

## Bucket layout

Application-generated keys use controlled prefixes:

- business-logos/
- exhibition-covers/
- event-covers/
- floor-plans/
- organizer-logos/
- organizer-covers/
- organizer-gallery/
- exhibition-media/
- exhibitor-documents/ for private documents

Only the explicitly public prefixes are eligible for the public storage proxy. Exhibitor documents remain behind the authenticated document-download route.

## Security requirements

The production bucket should:

1. Use a dedicated ExhibitTix service identity, not a personal cloud account.
2. Block anonymous bucket writes.
3. Grant the application only the object operations it needs.
4. Encrypt objects at rest using the provider's managed encryption or an approved customer-managed key.
5. Keep private documents non-public.
6. Use HTTPS/TLS for all object-storage traffic.
7. Enable provider access/audit logging where available.
8. Configure lifecycle/retention rules only after confirming they do not remove active event assets.
9. Keep production and staging buckets separate.
10. Avoid putting secrets, payment data, or raw authentication credentials into uploaded files.

## Upload behavior

The API:

- accepts only the supported MIME types;
- limits uploads to 5 MB per request;
- checks file magic bytes against the declared MIME type;
- generates UUID-based filenames;
- writes to object storage before the request continues in S3 mode;
- removes temporary local files after successful persistence;
- fails the request if object-storage persistence fails.

This prevents a successful database record from being created when the object itself was not persisted.

## Public vs private assets

Public event/branding media can use fileUrl() and the configured public base URL or API storage proxy.

Private exhibitor documents must use privateStoredFileReference() and the authenticated /api/documents/:id/download endpoint. Do not expose s3:// references or private object keys to visitors.

## Provisioning checklist

Before calling production object storage ready:

- [ ] Production bucket created in the intended region.
- [ ] Dedicated service credentials created.
- [ ] Bucket write/read/delete permissions tested with the application identity.
- [ ] Public access disabled for private prefixes.
- [ ] Encryption enabled.
- [ ] HTTPS-only access enforced.
- [ ] Production and staging buckets are different.
- [ ] STORAGE_* values installed in the production secret manager.
- [ ] Application starts successfully with STORAGE_PROVIDER=s3.
- [ ] Upload a synthetic logo/image and verify it is retrievable.
- [ ] Upload a synthetic exhibitor PDF and verify authenticated download.
- [ ] Delete both test objects and verify deletion.
- [ ] Verify the database contains object-storage references rather than container-local /uploads URLs.
- [ ] Verify a container restart does not remove application assets.

## What is and is not complete

Repository readiness: implemented. The storage abstraction, S3-compatible upload/delete/read paths, production guard, private/public separation, and tests are in the codebase.

Infrastructure provisioning: external. The real production bucket, credentials, encryption/policy settings, and secret-manager values still have to be created and verified outside Git.

Do not mark P1-2 fully complete until the provisioning checklist has been executed against the real production environment.
