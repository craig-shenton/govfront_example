export const demoAccounts = [
  {
    id: 'nhs-reporter',
    provider: 'nhs',
    displayName: 'NHS contributor',
    description: 'Submit reports and view your own receipts.',
    roles: ['contributor']
  },
  {
    id: 'civil-service-reporter',
    provider: 'civil-service',
    displayName: 'Civil Service contributor',
    description: 'Submit reports and view your own receipts.',
    roles: ['contributor']
  },
  {
    id: 'civil-service-unassigned',
    provider: 'civil-service',
    displayName: 'Unassigned Civil Service account',
    description: 'Has no access to this collection.',
    roles: []
  },
  {
    id: 'reviewer',
    provider: 'administration',
    displayName: 'Reviewer',
    description: 'View and filter submissions.',
    roles: ['reviewer']
  },
  {
    id: 'export-reviewer',
    provider: 'administration',
    displayName: 'Reviewer with export access',
    description: 'View, filter and export submissions.',
    roles: ['reviewer', 'exporter']
  },
  {
    id: 'admin',
    provider: 'administration',
    displayName: 'Demo administrator',
    description: 'View, export and delete demo submissions.',
    roles: ['collection-admin', 'reviewer', 'exporter', 'submission-manager']
  }
];
