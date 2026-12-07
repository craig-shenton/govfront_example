import express from 'express';
import { requireCsrfToken, requirePermission } from '../auth/access.js';
import { getAnswerSections } from '../collections/formModules.js';
import { SUBMISSION_CATEGORIES } from '../constants/formOptions.js';

/**
 * Create router for viewing, filtering, exporting, and deleting submissions.
 * @param {ReturnType<import('../db/database.js').createDatabase>} db
 */
export function createAdminRoutes(db) {
  const router = express.Router();
  router.use('/submissions', requirePermission('canReview'));

  router.get('/submissions', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const filters = { ...req.access.scope, search, category };
    const { collectionId, workspaceId } = req.access.scope;
    const collection = db.getCollection(collectionId, workspaceId);
    const versions = new Map();
    const submissions = db.listSubmissions({ ...filters, limit: 200 }).map((submission) => {
      const versionId = submission.collectionVersionId;
      if (versionId && !versions.has(versionId)) {
        versions.set(versionId, db.getCollectionVersion(collectionId, versionId, workspaceId));
      }
      return { ...submission, versionNumber: versions.get(versionId)?.number };
    });
    const filteredCount = db.countSubmissions(filters);
    const stats = db.getStats(req.access.scope);
    const hasCategories = collection?.published?.modules.includes('submission-details') ||
      SUBMISSION_CATEGORIES.some(({ value }) => stats.byCategory[value] > 0);

    const exportParams = new URLSearchParams();
    if (search) exportParams.set('search', search);
    if (category) exportParams.set('category', category);
    const exportQuery = exportParams.toString() ? `?${exportParams.toString()}` : '';

    res.render('submissions/index.njk', {
      pageTitle: 'Collected submissions',
      currentSection: 'submissions',
      submissions,
      collectionTitle: collection?.published?.title,
      archived: Boolean(collection?.archivedAt),
      filteredCount,
      stats,
      categories: hasCategories ? SUBMISSION_CATEGORIES : [],
      filters: { search, category },
      exportQuery,
      deletedReference: typeof req.query.deleted === 'string' ? req.query.deleted : ''
    });
  });

  router.get('/submissions/export.csv', requirePermission('canExport'), (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const csv = db.exportSubmissionsCsv({ ...req.access.scope, search, category });
    const dateStamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="submissions-${dateStamp}.csv"`
    );
    res.send(csv);
  });

  router.get('/submissions/export.json', requirePermission('canExport'), (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const items = db.listSubmissions({ ...req.access.scope, search, category, limit: 10000 });
    const dateStamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="submissions-${dateStamp}.json"`
    );
    res.send(JSON.stringify({ count: items.length, submissions: items }, null, 2));
  });

  router.get('/submissions/:reference', (req, res) => {
    const submission = db.getSubmissionByReference(req.params.reference, req.access.scope);
    if (!submission) {
      return res.status(404).render('error.njk', {
        pageTitle: 'Submission not found',
        currentSection: 'submissions',
        heading: 'Submission not found',
        message: 'No submission exists with that reference number.'
      });
    }

    const { collectionId, workspaceId } = req.access.scope;
    const version = submission.collectionVersionId
      ? db.getCollectionVersion(collectionId, submission.collectionVersionId, workspaceId)
      : null;
    return res.render('submissions/detail.njk', {
      pageTitle: `Submission ${submission.reference}`,
      currentSection: 'submissions',
      backLinkHref: `${res.locals.collectionBasePath}/submissions`,
      backLinkText: 'Back to all submissions',
      submission,
      version,
      answerSections: version ? getAnswerSections(version, submission.answers) : []
    });
  });

  router.post('/submissions/:reference/delete', requirePermission('canDelete'), requireCsrfToken, (req, res) => {
    const { reference } = req.params;
    const deleted = db.deleteSubmissionByReference(reference, req.access.scope);
    if (!deleted) {
      return res.status(404).render('error.njk', {
        pageTitle: 'Submission not found',
        currentSection: 'submissions',
        heading: 'Submission not found',
        message: 'No submission exists with that reference number.'
      });
    }

    return res.redirect(`${res.locals.collectionBasePath}/submissions?deleted=${encodeURIComponent(reference)}`);
  });

  return router;
}
