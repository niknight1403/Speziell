# S31: Meisterstücke – Handwerk, das nicht jeder kann

Brand motto (login, home and page title): **Speziell – Handwerk, das nicht jeder kann.**

Speziell is a place for specialists to present their particular abilities, not a generic trades directory. Existing matching, quote, reference-readiness, contact consent and closed public launch gates remain unchanged.

## Internal workflow

1. Specialist with an existing profile opens Studio → Mein Handwerks-Atelier.
2. Select an actual visual work sample: special floors; seamless stone/marble wall or floor; LED/light art; water/glass; movable floors; own innovation. Describe technique, materials and potential use. Each post has one photo or video; several posts form a portfolio. There are deliberately no invented price guides, sample companies, or claims of worldwide uniqueness.
3. Confirm rights to present the work **internally** and absence of personal/customer data. Images are decoded and re-encoded; short MP4s are decoded and re-encoded as mute H.264, stripping source audio, ancillary tracks and metadata. No external storage, transcoding service or AI provider.
4. New cards are pending by default; admin can preview and approve or hide them. Only authenticated users can see approved cards. Owner/admin can see private assets, owner can delete. Admin can withdraw approval, immediately preventing future media and listing access by another tester. Already-viewed copies cannot be recalled. No anonymous or public gallery even when other public flags are later enabled.
5. Customers find Meisterstücke from the app home and filter by category. Photos and videos load only on explicit request to conserve data. This does not start a commercial pilot, generate leads, change payment/credits, or authorize marketing. Uploaded demonstrations do not independently prove quality, qualifications or global uniqueness.

## Zero-extra-cost safeguards

Up to 60 cards overall, 8 per specialist, 24 MiB gallery data overall, 8 MiB per specialist; max 4 MiB upload, 3 MiB stored. MP4 input H.264/HEVC ≤12 sec, up to 1920×1080 equivalent pixels, ≤60 FPS, transcoded at up to 960 px/24 FPS. One concurrent local video validation per process, bounded duration, output and subprocess time; jpg validation reuses existing bounded workers. Database advisory transaction lock makes quota concurrency-safe across app processes. No claims about hosting capacity until the actual workspace plan and storage are verified; these are application payload limits, not a provider bill guarantee. Dockerfile supplies ffmpeg/ffprobe and preserves migration/start semantics. If binaries unavailable, video upload fails closed; old photo and inquiry features remain. No automatic public release.

Beta 3 Android chooser accepts image/PDF/JSON only; candidate source adds explicit MP4 without widening generic file types or origin trust. Existing device install is not an update proof. A later private APK release must use a separate package (unless a genuine compatible signer and in-place data migration can be verified) and validated exact source, CI, live backend and two emulator cycles. Do not remove prior betas.

## Acceptance

- Native TS/Java checks and genuine synthetic FFmpeg video fixtures; invalid, spoofed, overlong input rejected; source metadata and audio removed.
- S31 actual isolated DB and Chromium flow: specialist upload; denied pre-review customer read; admin approval; customer category filter, actual image and video decode; withdrawal denies subsequent read; owner delete; no public registration or payments. S29 restore copies the actual hidden synthetic clip and all existing data cross-checked byte-for-byte; no production backups claimed.
- Android package and user device remain distinct acceptance gates.
