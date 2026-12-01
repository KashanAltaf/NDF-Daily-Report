'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const JIRA_BASE_URL = (process.env.JIRA_BASE_URL || 'https://namipay-team.atlassian.net').replace(/\/$/, '');
const JIRA_EMAILS = (process.env.JIRA_EMAIL || '')
  .split(',')
  .map(function (s) { return s.trim(); })
  .filter(Boolean);
const JIRA_EMAIL = JIRA_EMAILS[0] || '';
const JIRA_API_TOKEN = (process.env.JIRA_API_TOKEN || '').split(',')[0].trim();
const JIRA_API_TOKENS = (process.env.JIRA_API_TOKEN || '')
  .split(',')
  .map(function (s) { return s.trim(); })
  .filter(Boolean);
const JIRA_API_TOKEN_NAMIPAY = (process.env.JIRA_API_TOKEN_NAMIPAY || '').trim();

function tokenForEmail(email, index) {
  var addr = String(email || '').trim().toLowerCase();
  if (addr.indexOf('@namipay.com.sa') >= 0 && JIRA_API_TOKEN_NAMIPAY) return JIRA_API_TOKEN_NAMIPAY;
  if (JIRA_API_TOKENS[index]) return JIRA_API_TOKENS[index];
  if (addr.indexOf('@veroke.com') >= 0 && JIRA_API_TOKENS[0]) return JIRA_API_TOKENS[0];
  return '';
}

function jiraAuthAccounts() {
  return JIRA_EMAILS.map(function (email, index) {
    return { email: email, token: tokenForEmail(email, index) };
  }).filter(function (account) {
    return account.email && account.token;
  });
}
/** Comma-separated Jira project keys (PB + Space Merchant Portal / POR + WEB) */
const JIRA_PROJECTS = (process.env.JIRA_PROJECT || 'PB,POR,WEB')
  .split(',')
  .map(function (s) { return s.trim(); })
  .filter(Boolean);
const JIRA_PROJECT = JIRA_PROJECTS[0] || 'PB';
/** Default report module when summary has no [Module] prefix */
const PROJECT_MODULE_DEFAULTS = {
  POR: 'Space Merchant Portal',
  WEB: 'WEB'
};

const REPORTERS = ['Munawar Gul', 'Kashan Altaf'];

function reportersInJql() {
  return 'reporter in (' + REPORTERS.map(function (n) { return '"' + n + '"'; }).join(', ') + ')';
}

/**
 * Defect log / bug tracker — only issues created (reported) by QA.
 * Do not include items merely because they are assigned to QA.
 */
function defectReporterJql() {
  return reportersInJql();
}

const TEXT_FILTER = (process.env.JIRA_TEXT_FILTER || '').trim();

/** Jira workflow statuses used by this report */
const STATUS = {
  OPEN: 'To Do',
  OPEN_BUG_ISSUE: 'Bug/Issue',
  FIXED: 'Create-PRD-PR',
  DONE: 'Done',
  RETEST: 'UAT-Testing',
  DEPLOYMENT: 'UAT-Deployment',
  MERGE: 'UAT-MERGE-ISSUE',
  CLOSED: 'UAT-PR-Approval',
  CANCELED: 'CANCELED',
  IMPROVEMENT: 'IMPROVEMENT',
  /** WEB board testing lanes (same open / pending role as To Do on PB/POR) */
  QA_TESTING: 'QA-Testing',
  /** Jira WEB board spelling (typo preserved to match workflow) */
  BUSINESS_TESTING: 'Bussiness-Testing',
  BUSINESS_TESTING_ALT: 'Business-Testing'
};

const OPEN_STATUSES = [STATUS.OPEN, STATUS.OPEN_BUG_ISSUE];
/** Sub-task / WEB open lanes — same defect-log treatment as PB/POR To Do */
const SUBTASK_OPEN_STATUSES = [
  STATUS.OPEN,
  STATUS.OPEN_BUG_ISSUE,
  'In Progress',
  STATUS.QA_TESTING,
  STATUS.BUSINESS_TESTING,
  STATUS.BUSINESS_TESTING_ALT
];
/** Create-PRD-PR and Done both display as Fixed in the report */
const FIXED_STATUSES = [STATUS.FIXED, STATUS.DONE];

const CLOSED_STATUSES = [];
/** Only Canceled is fully excluded; UAT-PR-Approval maps to Awaiting PR Approval */
const EXCLUDED_STATUSES = [STATUS.CANCELED];

function excludedStatusesInJql() {
  return EXCLUDED_STATUSES.map(function (s) { return '"' + s + '"'; }).join(', ');
}

function fixedStatusesInJql() {
  return FIXED_STATUSES.map(function (s) { return '"' + s + '"'; }).join(', ');
}

function projectJql() {
  if (JIRA_PROJECTS.length <= 1) return 'project = ' + JIRA_PROJECT;
  return 'project in (' + JIRA_PROJECTS.join(', ') + ')';
}

function enhancementsProjectJql() {
  return 'project = PB';
}

function defaultModuleForProject(projectKey) {
  if (!projectKey) return '';
  return PROJECT_MODULE_DEFAULTS[String(projectKey).toUpperCase()] || '';
}

function fixedTodayClause() {
  return '(' +
    'status changed to "' + STATUS.FIXED + '" during (startOfDay(), now())' +
    ' OR status changed to "' + STATUS.DONE + '" during (startOfDay(), now())' +
    ' OR (created >= startOfDay() AND status in (' + fixedStatusesInJql() + '))' +
    ')';
}

function buildBaseJqlParts() {
  var parts = [
    projectJql(),
    // Company-managed boards use "Sub-task"; team-managed boards (POR) use "Subtask"
    'issuetype in (Bug, "Sub-task", Subtask)',
    defectReporterJql(),
  ];
  if (TEXT_FILTER) parts.push('(' + TEXT_FILTER + ')');
  return parts;
}

const BASE_JQL = buildBaseJqlParts().join(' AND ');
const OPEN_BUGS_SINCE = process.env.JIRA_OPEN_BUGS_SINCE || '2026-01-01';
/** Cutoff for Enhancements + Sales Portal Enhancements (defaults to 1 Jan 2026) */
const ENHANCEMENTS_SINCE = (process.env.JIRA_ENHANCEMENTS_SINCE || '2026-01-01').trim();
const GITHUB_PR_URL_UAT_FIELD = process.env.JIRA_GITHUB_PR_URL_UAT_FIELD || 'customfield_10649';

/** New bugs raised today — any Bug/Sub-task created today by QA reporters (any status) */
function todayJql(extra) {
  var jql = BASE_JQL + ' AND created >= startOfDay()';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY created DESC';
}

function defectOpenStatusesInJql() {
  return SUBTASK_OPEN_STATUSES.map(function (s) { return '"' + s + '"'; }).join(', ');
}

/** Open bugs since cutoff — To Do, Bug/Issue, or Sub-task In Progress */
function openBugsJql(extra) {
  var jql = BASE_JQL +
    ' AND created >= "' + OPEN_BUGS_SINCE + '"' +
    ' AND status in (' + defectOpenStatusesInJql() + ')';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY created DESC';
}

function awaitingPrDeploymentStatusesInJql() {
  // Include POR/PB deployment & approval lane names used on Merchant/Sales Portal boards
  return '"' + STATUS.DEPLOYMENT + '", "' + STATUS.MERGE + '", "' + STATUS.CLOSED + '"' +
    ', "PRD-PR-APPROVAL", "PRD-DB-DEPLOYMENT", "PRD-Deployment", "UAT-DB-APPROVAL"';
}

function portalOpenExtraStatusesInJql() {
  // Status literally named "Bug" (POR), ON-HOLD, and WEB testing lanes should still appear in defect log
  return '"Bug", "ON-HOLD", "On Hold", "' + STATUS.QA_TESTING + '", "' +
    STATUS.BUSINESS_TESTING + '", "' + STATUS.BUSINESS_TESTING_ALT + '"';
}

/** True for WEB open/testing lane names that mirror PB/POR open pending */
function isWebOpenStatusName(statusName) {
  var s = String(statusName || '').replace(/[\s_\-\/]+/g, '').trim().toLowerCase();
  return s === 'qatesting' || s === 'bussinesstesting' || s === 'businesstesting';
}

/** Today's bugs for defect log — open statuses created today, Awaiting PR Deployment statuses, Fixed/Done today, or Canceled today */
function todayDefectLogJql(extra) {
  var jql = BASE_JQL + ' AND (' +
    '(created >= startOfDay() AND status in (' + defectOpenStatusesInJql() + ', ' + fixedStatusesInJql() + ', "' + STATUS.CANCELED + '"))' +
    ' OR status in (' + awaitingPrDeploymentStatusesInJql() + ', ' + portalOpenExtraStatusesInJql() + ')' +
    ' OR status changed to "' + STATUS.FIXED + '" during (startOfDay(), now())' +
    ' OR status changed to "' + STATUS.DONE + '" during (startOfDay(), now())' +
    ' OR status changed to "' + STATUS.CANCELED + '" during (startOfDay(), now())' +
    ')';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY created DESC';
}

/** Fixed today — Create-PRD-PR or Done today (tracker: "Fixed verified in this session") */
function fixedTodayJql(extra) {
  var jql = BASE_JQL + ' AND ' + fixedTodayClause();
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/** Canceled today — moved to CANCELED today (tracker: "Parked / Deferred") */
function canceledTodayJql(extra) {
  var jql = BASE_JQL + ' AND (' +
    'status changed to "' + STATUS.CANCELED + '" during (startOfDay(), now())' +
    ' OR (created >= startOfDay() AND status = "' + STATUS.CANCELED + '")' +
    ')';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/** Enhancements — PB only. Task in To Do, or Bug/Task in IMPROVEMENT. No defect-log text filter. */
function enhancementsJql(extra) {
  var jql = enhancementsProjectJql() +
    ' AND ' + reportersInJql() +
    ' AND created >= "' + ENHANCEMENTS_SINCE + '"' +
    ' AND ((issuetype = Task AND status = "' + STATUS.OPEN + '") OR (issuetype in (Bug, Task) AND status = "' + STATUS.IMPROVEMENT + '"))';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY created DESC';
}

/** Enhancement tasks fixed today — PB Task moved to Create-PRD-PR or Done today */
function enhancementsFixedTodayJql(extra) {
  var jql = enhancementsProjectJql() +
    ' AND issuetype = Task' +
    ' AND ' + reportersInJql() +
    ' AND status in (' + fixedStatusesInJql() + ')' +
    ' AND (status changed to "' + STATUS.FIXED + '" during (startOfDay(), now()) OR status changed to "' + STATUS.DONE + '" during (startOfDay(), now()) OR created >= startOfDay())';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/** Regression bugs — currently Bug/Issue, previously moved from Create-PRD-PR back to Bug/Issue */
function regressionBugsJql(extra) {
  var jql = BASE_JQL +
    ' AND created >= "' + OPEN_BUGS_SINCE + '"' +
    ' AND status = "' + STATUS.OPEN_BUG_ISSUE + '"' +
    ' AND status changed from "' + STATUS.FIXED + '" to "' + STATUS.OPEN_BUG_ISSUE + '"';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/** Active bugs for tracker buckets (excludes Canceled and historical Done) */
function activeBugsJql(extra) {
  var jql = BASE_JQL +
    ' AND created >= "' + OPEN_BUGS_SINCE + '"' +
    ' AND status not in (' + excludedStatusesInJql() + ', "' + STATUS.DONE + '")';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY created DESC';
}

/** Bugs/Sub-tasks currently in UAT-Testing (for Verified on UAT comment check) */
function uatTestingBugsJql(extra) {
  var jql = BASE_JQL +
    ' AND created >= "' + OPEN_BUGS_SINCE + '"' +
    ' AND status = "' + STATUS.RETEST + '"';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/** Issues updated today — scan for Verified on UAT comments even if status is still open (e.g. To Do) */
function updatedTodayBugsJql(extra) {
  var jql = BASE_JQL + ' AND updated >= startOfDay()';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/** Updated today with Verified on UAT in comments (JQL fallback when comment API is unavailable) */
function verifiedOnUatTodayCommentJql(extra) {
  var jql = BASE_JQL +
    ' AND updated >= startOfDay()' +
    ' AND comment ~ "\\"Verified on UAT\\""';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/**
 * UAT-Testing issues whose comments mention Verified on UAT (Jira text search).
 * Primary stay-out signal when per-issue comment fetch is flaky in production.
 */
function verifiedOnUatCommentJql(extra) {
  var jql = BASE_JQL +
    ' AND created >= "' + OPEN_BUGS_SINCE + '"' +
    ' AND status = "' + STATUS.RETEST + '"' +
    ' AND comment ~ "\\"Verified on UAT\\""';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

/**
 * Scope tested today candidates — any issue type in PB/POR/WEB updated recently with a
 * "Verified on UAT" comment mention. Author + comment calendar date are enforced in
 * collectScopeVerifiedTodayIssues (includes Story, Bug, Task, Sub-task, etc.).
 */
function scopeVerifiedTodayJql(extra) {
  var jql = projectJql() +
    ' AND updated >= startOfDay(-1)' +
    ' AND comment ~ "\\"Verified on UAT\\""';
  if (extra) jql += ' AND ' + extra;
  return jql + ' ORDER BY updated DESC';
}

module.exports = {
  JIRA_BASE_URL,
  JIRA_EMAIL,
  JIRA_EMAILS,
  JIRA_API_TOKEN,
  JIRA_API_TOKEN_NAMIPAY,
  tokenForEmail,
  jiraAuthAccounts,
  JIRA_PROJECT,
  JIRA_PROJECTS,
  PROJECT_MODULE_DEFAULTS,
  REPORTERS,
  STATUS,
  OPEN_STATUSES,
  FIXED_STATUSES,
  CLOSED_STATUSES,
  EXCLUDED_STATUSES,
  BASE_JQL,
  OPEN_BUGS_SINCE,
  ENHANCEMENTS_SINCE,
  GITHUB_PR_URL_UAT_FIELD,
  projectJql,
  defaultModuleForProject,
  isWebOpenStatusName,
  todayJql,
  openBugsJql,
  todayDefectLogJql,
  fixedTodayJql,
  canceledTodayJql,
  enhancementsJql,
  enhancementsFixedTodayJql,
  regressionBugsJql,
  activeBugsJql,
  uatTestingBugsJql,
  updatedTodayBugsJql,
  verifiedOnUatTodayCommentJql,
  verifiedOnUatCommentJql,
  scopeVerifiedTodayJql,
  browseUrl: function (key) {
    return JIRA_BASE_URL + '/browse/' + key;
  }
};
