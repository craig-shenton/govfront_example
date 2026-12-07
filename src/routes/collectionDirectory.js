import { requireAccount } from '../auth/access.js';

export function createCollectionDirectory(db) {
  return [requireAccount, (req, res) => {
    const { account, scope: { workspaceId } } = req.access;
    const collections = db.listCollections(workspaceId).flatMap(({ id, published, archivedAt }) => {
      if (!published) return [];
      const roles = db.getCollectionRoles(account.id, id, workspaceId);
      const draft = req.session.collectionDrafts?.[`collection:${id}`];
      const hasDraft = draft?.ownerAccountId === account.id && draft.workspaceId === workspaceId;
      const canSubmit = roles.includes('contributor') && (!archivedAt || hasDraft);
      const canReview = roles.includes('reviewer');
      if (!canSubmit && !canReview) return [];

      const basePath = `/collections/${encodeURIComponent(id)}`;
      return [{
        title: published.title,
        description: published.description,
        archived: Boolean(archivedAt),
        startHref: canSubmit ? `${basePath}/${hasDraft ? 'check-your-answers' : 'start'}` : null,
        startLabel: hasDraft ? 'Continue your submission' : 'Start a submission',
        submissionsHref: canReview ? `${basePath}/submissions` : null
      }];
    });

    return res.render('collections/index.njk', {
      pageTitle: 'Collections',
      currentSection: 'collections',
      collections
    });
  }];
}
