'use strict';
/* The database changes, in order. To add one: create the next numbered file next to this one, exporting `id` and `sql`
   (a list of statements), and add it to the end of this list. Rules:
   - never edit or reorder a migration that has been released; write a new one that corrects it
   - don't write a literal ? in the SQL, not even in a comment (server/pg.js treats it as a placeholder)
   - prefer additions (new tables, new columns with a default). Anything that deletes, renames or rewrites data is held
     back until a person approves it with a verified backup (see server/migrate.js and docs/handover/DATABASE_SETUP.md) */
module.exports = [
  require('./0001-portal-tables'),
  require('./0002-business-control'),
  require('./0003-catalogues'),
  require('./0004-delivery'),
  require('./0005-dispatch'),
  require('./0006-pricing')
];
