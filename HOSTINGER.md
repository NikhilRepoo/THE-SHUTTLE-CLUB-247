# Hostinger deployment

Import the GitHub repository on branch main. Use framework Other, Node.js runtime, Node 24.x, root directory ./, npm, build command npm run build, and entry file server.cjs. Leave the output directory blank so the root entry file and generated dist/server bundle are available together.

Set REVIEW_KEY in the site environment to a new organizer access key. Set PUBLIC_ORIGIN to the new HTTPS origin before enabling hosted checkout. Follow INTEGRATIONS.md for optional checkout and notification services.

The Node server uses SQLite and private attachment storage in the same database. The default location is ~/.shuttle-club-247/tournament.sqlite. If the hosting account provides a different persistent private directory outside the app root and public_html, set SHUTTLE_DATA_DIR to its absolute path. Verify that the directory survives a redeployment and include the database in backups using a SQLite-aware backup method. Run only one deployment against this directory at a time.

Hostinger starts with a separate database. GitHub carries the source and schema, not live registrations, payment records or uploaded documents. Plan a data import and verify it before accepting real entries on the new host. Keep the existing Sites link in use until the cutover. Test registration, admin authentication, a sample upload and its private preview, and data persistence across a redeploy.
