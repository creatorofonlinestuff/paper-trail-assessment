/**
 * Student portal tab ownership.
 *
 * Each tab owns exactly one surface. My space (home/enter) is the command
 * center; My attempts is the only attempt-history archive. Keeping this mapping
 * in one place prevents the two dashboards from rendering duplicate content.
 */

export type StudentTabKey =
  | 'home'
  | 'enter'
  | 'attempts'
  | 'practice'
  | 'peer'
  | 'resources'
  | 'study'
  | 'analytics'
  | 'account';

export type StudentSurface =
  | 'command-center'
  | 'attempt-history'
  | 'practice'
  | 'peer-review'
  | 'resources'
  | 'study-lab'
  | 'analytics'
  | 'account';

export interface StudentTabDescriptor {
  key: StudentTabKey;
  surface: StudentSurface;
  label: string;
  testId: string;
}

const DESCRIPTORS: Record<StudentTabKey, StudentTabDescriptor> = {
  home: { key: 'home', surface: 'command-center', label: 'My space', testId: 'student-home' },
  enter: { key: 'enter', surface: 'command-center', label: 'My space', testId: 'student-home' },
  attempts: { key: 'attempts', surface: 'attempt-history', label: 'My attempts', testId: 'my-attempts' },
  practice: { key: 'practice', surface: 'practice', label: 'Study lab', testId: 'student-practice' },
  peer: { key: 'peer', surface: 'peer-review', label: 'Peer review', testId: 'peer-review' },
  resources: { key: 'resources', surface: 'resources', label: 'Resource Library', testId: 'resource-library' },
  study: { key: 'study', surface: 'study-lab', label: 'Study lab', testId: 'study-library' },
  analytics: { key: 'analytics', surface: 'analytics', label: 'Analytics', testId: 'analytics-panel' },
  account: { key: 'account', surface: 'account', label: 'Account', testId: 'account-settings' },
};

export function describeStudentTab(tab: unknown): StudentTabDescriptor {
  const key = String(tab ?? '').trim().toLowerCase() as StudentTabKey;
  return DESCRIPTORS[key] || DESCRIPTORS.home;
}

export function isStudentSurfaceActive(activeTab: unknown, surface: StudentSurface): boolean {
  return describeStudentTab(activeTab).surface === surface;
}
