import test from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage, isConnectionError, isPageDeletedError, isRefusedEdit, isSignInCancelled } from './errors.js';

test('strips the IPC wrapper from error messages', () => {
  const err = new Error("Error invoking remote method 'notion:create': Error: Could not find database");
  assert.equal(errorMessage(err), 'Could not find database');
});

test('"not signed in" from the main process becomes a readable message', () => {
  const err = new Error("Error invoking remote method 'notion:create': Error: NOT_SIGNED_IN");
  assert.notEqual(errorMessage(err), 'NOT_SIGNED_IN');
  assert.match(errorMessage(err), /Notion/);
});

test('a sign-in the user cancelled is recognised', () => {
  assert.equal(isSignInCancelled(new Error("Error invoking remote method 'auth:signIn': Error: SIGN_IN_CANCELLED")), true);
  assert.equal(isSignInCancelled(new Error('Notion sign-in failed (invalid_grant)')), false);
});

test('no connection becomes a readable message without technical detail', () => {
  for (const detail of [
    'Network error reaching Notion: fetch failed',
    'Network error reaching the sync server: The operation was aborted due to timeout',
    'Notion did not answer in time. Check your internet connection and try again.',
  ]) {
    const shown = errorMessage(new Error(`Error invoking remote method 'notion:create': Error: ${detail}`));
    assert.equal(shown, "Can't connect. Check your internet connection and try again.");
  }
  assert.equal(isConnectionError('Could not find database: Network errors'), false);
});

test('only a page Notion says is gone counts as deleted', () => {
  assert.equal(isPageDeletedError('Could not find page with ID: 1f4'), true);
  assert.equal(isPageDeletedError("Can't edit block that is archived. You must unarchive the block before editing."), true);
  assert.equal(isPageDeletedError('Notion API error (HTTP 404)'), true);
  assert.equal(isPageDeletedError('Could not find property 404-review'), false);
  assert.equal(isPageDeletedError(undefined), false);
});

test('a value Notion refuses for good is told apart from a failure that can pass', () => {
  assert.equal(isRefusedEdit('Client is not a property that exists.'), true);
  assert.equal(isRefusedEdit('Client is expected to be rich_text.'), true);
  assert.equal(isRefusedEdit('body failed validation: body.properties.Hours.number should be a number'), true);
  assert.equal(isRefusedEdit('Network error reaching Notion: fetch failed'), false);
  assert.equal(isRefusedEdit('Notion API error (HTTP 502)'), false);
});
