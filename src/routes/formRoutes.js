import express from 'express';
import {
  CONTACT_PREFERENCES,
  SUBMISSION_CATEGORIES,
  TOPIC_OPTIONS,
  formatGovUkDate,
  getOptionLabel
} from '../constants/formOptions.js';
import {
  validatePersonalDetails,
  validatePreferences,
  validateSubmissionDetails
} from '../validation/formValidator.js';

function getDraft(req) {
  if (!req.session.formDraft) {
    req.session.formDraft = {};
  }
  return req.session.formDraft;
}

function getIncompleteStepPath(draft) {
  if (!draft.personalDetails) {
    return '/questions/personal-details';
  }
  if (!draft.submissionDetails) {
    return '/questions/submission-details';
  }
  if (!draft.preferences) {
    return '/questions/preferences';
  }
  return null;
}

function getSafeReturnTarget(returnTo) {
  return returnTo === 'check-your-answers' ? '/check-your-answers' : null;
}

function buildSummaryViewModel(draft) {
  const { personalDetails, submissionDetails, preferences } = draft;
  const contactLabel = getOptionLabel(CONTACT_PREFERENCES, personalDetails.contactPreference);
  const contactPreferenceDisplay =
    personalDetails.contactPreference === 'phone' && personalDetails.phoneNumber
      ? `${contactLabel} (${personalDetails.phoneNumber})`
      : contactLabel;

  return {
    fullName: personalDetails.fullName,
    email: personalDetails.email,
    contactPreferenceDisplay,
    categoryLabel: getOptionLabel(SUBMISSION_CATEGORIES, submissionDetails.category),
    eventDateFormatted: formatGovUkDate(submissionDetails.eventDate),
    summary: submissionDetails.summary,
    topicLabels: preferences.topics.map((topic) => getOptionLabel(TOPIC_OPTIONS, topic))
  };
}

/**
 * Create router for the multi-step data collection journey.
 * @param {ReturnType<import('../db/database.js').createDatabase>} db
 */
export function createFormRoutes(db) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const stats = db.getStats();
    res.render('start.njk', {
      pageTitle: 'Start',
      currentSection: 'form',
      totalSubmissions: stats.total
    });
  });

  // Step 1: Personal details
  router.get('/questions/personal-details', (req, res) => {
    const draft = getDraft(req);
    const returnTo = req.query.returnTo === 'check-your-answers' ? 'check-your-answers' : '';

    res.render('personal-details.njk', {
      pageTitle: 'Your details',
      currentSection: 'form',
      backLinkHref: returnTo ? '/check-your-answers' : '/',
      returnTo,
      contactPreferences: CONTACT_PREFERENCES,
      values: draft.personalDetails || {},
      errors: {},
      errorSummary: []
    });
  });

  router.post('/questions/personal-details', (req, res) => {
    const result = validatePersonalDetails(req.body);
    const returnTo = req.body.returnTo === 'check-your-answers' ? 'check-your-answers' : '';

    if (!result.isValid) {
      return res.status(400).render('personal-details.njk', {
        pageTitle: 'Your details',
        currentSection: 'form',
        backLinkHref: returnTo ? '/check-your-answers' : '/',
        returnTo,
        contactPreferences: CONTACT_PREFERENCES,
        values: result.values,
        errors: result.errors,
        errorSummary: result.errorSummary
      });
    }

    const draft = getDraft(req);
    draft.personalDetails = result.values;

    const nextTarget = getSafeReturnTarget(returnTo) || '/questions/submission-details';
    return res.redirect(nextTarget);
  });

  // Step 2: Submission details
  router.get('/questions/submission-details', (req, res) => {
    const draft = getDraft(req);
    if (!draft.personalDetails) {
      return res.redirect('/questions/personal-details');
    }

    const returnTo = req.query.returnTo === 'check-your-answers' ? 'check-your-answers' : '';

    return res.render('submission-details.njk', {
      pageTitle: 'Submission details',
      currentSection: 'form',
      backLinkHref: returnTo ? '/check-your-answers' : '/questions/personal-details',
      returnTo,
      categories: SUBMISSION_CATEGORIES,
      values: draft.submissionDetails || {},
      errors: {},
      errorSummary: []
    });
  });

  router.post('/questions/submission-details', (req, res) => {
    const draft = getDraft(req);
    if (!draft.personalDetails) {
      return res.redirect('/questions/personal-details');
    }

    const result = validateSubmissionDetails(req.body);
    const returnTo = req.body.returnTo === 'check-your-answers' ? 'check-your-answers' : '';

    if (!result.isValid) {
      return res.status(400).render('submission-details.njk', {
        pageTitle: 'Submission details',
        currentSection: 'form',
        backLinkHref: returnTo ? '/check-your-answers' : '/questions/personal-details',
        returnTo,
        categories: SUBMISSION_CATEGORIES,
        values: result.values,
        errors: result.errors,
        errorSummary: result.errorSummary
      });
    }

    draft.submissionDetails = result.values;

    const nextTarget = getSafeReturnTarget(returnTo) || '/questions/preferences';
    return res.redirect(nextTarget);
  });

  // Step 3: Topics and declaration
  router.get('/questions/preferences', (req, res) => {
    const draft = getDraft(req);
    if (!draft.personalDetails) {
      return res.redirect('/questions/personal-details');
    }
    if (!draft.submissionDetails) {
      return res.redirect('/questions/submission-details');
    }

    const returnTo = req.query.returnTo === 'check-your-answers' ? 'check-your-answers' : '';

    return res.render('preferences.njk', {
      pageTitle: 'Topics and declaration',
      currentSection: 'form',
      backLinkHref: returnTo ? '/check-your-answers' : '/questions/submission-details',
      returnTo,
      topicOptions: TOPIC_OPTIONS,
      values: draft.preferences || {},
      errors: {},
      errorSummary: []
    });
  });

  router.post('/questions/preferences', (req, res) => {
    const draft = getDraft(req);
    if (!draft.personalDetails) {
      return res.redirect('/questions/personal-details');
    }
    if (!draft.submissionDetails) {
      return res.redirect('/questions/submission-details');
    }

    const result = validatePreferences(req.body);
    const returnTo = req.body.returnTo === 'check-your-answers' ? 'check-your-answers' : '';

    if (!result.isValid) {
      return res.status(400).render('preferences.njk', {
        pageTitle: 'Topics and declaration',
        currentSection: 'form',
        backLinkHref: returnTo ? '/check-your-answers' : '/questions/submission-details',
        returnTo,
        topicOptions: TOPIC_OPTIONS,
        values: result.values,
        errors: result.errors,
        errorSummary: result.errorSummary
      });
    }

    draft.preferences = result.values;
    return res.redirect('/check-your-answers');
  });

  // Check your answers
  router.get('/check-your-answers', (req, res) => {
    const draft = getDraft(req);
    const incompletePath = getIncompleteStepPath(draft);
    if (incompletePath) {
      return res.redirect(incompletePath);
    }

    return res.render('check-your-answers.njk', {
      pageTitle: 'Check your answers',
      currentSection: 'form',
      backLinkHref: '/questions/preferences',
      summary: buildSummaryViewModel(draft)
    });
  });

  router.post('/check-your-answers', (req, res) => {
    const draft = getDraft(req);
    const incompletePath = getIncompleteStepPath(draft);
    if (incompletePath) {
      return res.redirect(incompletePath);
    }

    const submission = db.createSubmission({
      ...draft.personalDetails,
      ...draft.submissionDetails,
      ...draft.preferences
    });

    req.session.formDraft = {};
    return res.redirect(`/confirmation/${encodeURIComponent(submission.reference)}`);
  });

  // Confirmation
  router.get('/confirmation/:reference', (req, res) => {
    const submission = db.getSubmissionByReference(req.params.reference);
    if (!submission) {
      return res.status(404).render('error.njk', {
        pageTitle: 'Submission not found',
        heading: 'Submission not found',
        message: 'We could not find a submission matching that reference number.'
      });
    }

    return res.render('confirmation.njk', {
      pageTitle: 'Submission complete',
      currentSection: 'form',
      submission
    });
  });

  return router;
}
