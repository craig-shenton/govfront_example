import express from 'express';
import { SUBMISSION_CATEGORIES } from '../constants/formOptions.js';

/**
 * Create router for viewing, filtering, exporting, and deleting submissions.
 * @param {ReturnType<import('../db/database.js').createDatabase>} db
 */
export function createAdminRoutes(db) {
  const router = express.Router();

  router.get('/submissions', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const submissions = db.listSubmissions({ search, category, limit: 200 });
    const filteredCount = db.countSubmissions({ search, category });
    const stats = db.getStats();

    const exportParams = new URLSearchParams();
    if (search) exportParams.set('search', search);
    if (category) exportParams.set('category', category);
    const exportQuery = exportParams.toString() ? `?${exportParams.toString()}` : '';

    res.render('submissions/index.njk', {
      pageTitle: 'Collected submissions',
      currentSection: 'submissions',
      submissions,
      filteredCount,
      stats,
      categories: SUBMISSION_CATEGORIES,
      filters: { search, category },
      exportQuery,
      deletedReference: typeof req.query.deleted === 'string' ? req.query.deleted : ''
    });
  });

  router.get('/submissions/export.csv', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const csv = db.exportSubmissionsCsv({ search, category });
    const dateStamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="submissions-${dateStamp}.csv"`
    );
    res.send(csv);
  });

  router.get('/submissions/export.json', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const items = db.listSubmissions({ search, category, limit: 10000 });
    const dateStamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="submissions-${dateStamp}.json"`
    );
    res.send(JSON.stringify({ count: items.length, submissions: items }, null, 2));
  });

  router.get('/submissions/:reference', (req, res) => {
    const submission = db.getSubmissionByReference(req.params.reference);
    if (!submission) {
      return res.status(404).render('error.njk', {
        pageTitle: 'Submission not found',
        currentSection: 'submissions',
        heading: 'Submission not found',
        message: 'No submission exists with that reference number.'
      });
    }

    return res.render('submissions/detail.njk', {
      pageTitle: `Submission ${submission.reference}`,
      currentSection: 'submissions',
      backLinkHref: '/submissions',
      backLinkText: 'Back to all submissions',
      submission
    });
  });

  router.post('/submissions/:reference/delete', (req, res) => {
    const { reference } = req.params;
    const deleted = db.deleteSubmissionByReference(reference);
    if (!deleted) {
      return res.status(404).render('error.njk', {
        pageTitle: 'Submission not found',
        currentSection: 'submissions',
        heading: 'Submission not found',
        message: 'No submission exists with that reference number.'
      });
    }

    return res.redirect(`/submissions?deleted=${encodeURIComponent(reference)}`);
  });

  return router;
}
