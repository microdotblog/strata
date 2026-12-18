/* eslint-env jest */
import {act, create} from 'react-test-renderer';
import {Alert, Button, NativeModules} from 'react-native';
import {getSnapshot} from 'mobx-state-tree';
import AsyncStorage from '@react-native-async-storage/async-storage';
import SFInfo from 'react-native-sensitive-info';
import {SheetManager} from 'react-native-actions-sheet';

import Auth from '../src/stores/Auth';
import LoginScreen from '../src/screens/login/Login';
import Tokens from '../src/stores/Tokens';
import Login from '../src/stores/Login';
import Posting from '../src/stores/Posting';
import App from '../src/stores/App';
import MicroBlogApi, {
  API_ERROR,
  LOGIN_TOKEN_INVALID,
} from '../src/api/MicroBlogApi';
import MicroPubApi, {FETCH_ERROR, POST_ERROR} from '../src/api/MicroPubApi';

// MobX uses React Native's batcher under Metro, and looks for React DOM in Jest.
jest.mock('react-dom', () => require('react-native'), {virtual: true});
jest.mock('react-native-sensitive-info', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  deleteItem: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-actions-sheet', () => ({
  SheetManager: {hideAll: jest.fn(), hide: jest.fn(), show: jest.fn()},
}));
jest.mock('react-native-simple-toast', () => ({}));
jest.mock('react-native-inappbrowser-reborn', () => ({}));
jest.mock('@react-native-clipboard/clipboard', () => ({}));
jest.mock('react-native-url-polyfill', () => ({URL: global.URL}));

const alice = {username: 'alice', token: 'first', plan: 'premium'};
const bob = {username: 'bob', token: 'second', plan: 'premium'};
const endpoint = 'https://micro.blog/micropub';
const originalFetch = global.fetch;
const response = (status, data) => ({
  status,
  ok: status >= 200 && status < 300,
  json: jest.fn(async () => {
    if (typeof data === 'string') throw new Error('Plain text response');
    return data;
  }),
});
let keychain;

beforeEach(async () => {
  global.fetch = jest.fn();
  jest.useFakeTimers({
    doNotFake: ['queueMicrotask', 'setImmediate', 'nextTick'],
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  SFInfo.getItem.mockImplementation(async key => keychain.get(key));
  SFInfo.setItem.mockImplementation(async (key, value) =>
    keychain.set(key, value),
  );
  SFInfo.deleteItem.mockImplementation(async key => keychain.delete(key));
  keychain = new Map();
  await Auth.logout_all_user();
  await Auth.handle_new_login(alice);
  jest.clearAllMocks();
});

afterEach(async () => {
  await Auth.logout_all_user();
  jest.useRealTimers();
  jest.restoreAllMocks();
  global.fetch = originalFetch;
});

it('handles concurrent plain-text 401s once and shows a prompt for the rejected account', async () => {
  global.fetch.mockResolvedValue(response(401, 'Invalid token'));
  const user = Auth.selected_user;
  await Promise.all([
    user.fetch_bookmarks(),
    user.fetch_tags(),
    user.fetch_highlights(),
  ]);
  expect(Auth.is_logged_in()).toBe(false);
  expect(Auth.expired_username).toBe('alice');
  expect(Tokens.tokens).toHaveLength(0);
  expect(SheetManager.hideAll).toHaveBeenCalledTimes(1);
  expect(App.is_loading_bookmarks).toBe(false);
  expect(App.is_loading_highlights).toBe(false);
});

it('treats the verification error returned with HTTP 200 as an expired session', async () => {
  global.fetch.mockResolvedValue(
    response(200, {error: 'App token was not valid.'}),
  );
  await Auth.selected_user.hydrate();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(Auth.expired_username).toBe('alice');
  expect(Auth.selected_user).toBeNull();
  expect(Auth.users).toHaveLength(0);
});

it('keeps an active account when a link or manually entered login is invalid', async () => {
  global.fetch.mockResolvedValue(response(401, 'Invalid token'));
  expect(await MicroBlogApi.login_with_token('bad')).toBe(LOGIN_TOKEN_INVALID);
  expect(Auth.selected_user.username).toBe('alice');
});

it('does not prompt on a network failure, permissions error, or server outage', async () => {
  global.fetch
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response(403, 'Token missing required scope'))
    .mockResolvedValueOnce(response(503, {error: 'invalid_token'}))
    .mockResolvedValueOnce(response(200, {error: 'Temporary failure'}));
  expect(await MicroBlogApi.fetch_notebooks()).toBe(API_ERROR);
  expect(await MicroBlogApi.get_bookmarks()).toBe(API_ERROR);
  await Auth.selected_user.check_for_update_account_status();
  await Auth.selected_user.check_for_update_account_status();
  expect(Auth.selected_user.token()).toBe(alice.token);
  expect(Auth.expired_username).toBeNull();
});

it('saves a replacement token and ignores a concurrent rejection of the old one', async () => {
  let finish;
  global.fetch
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(response(401, 'Invalid token'))
    .mockResolvedValueOnce(response(200, {items: []}));
  const user = Auth.selected_user;
  const check = user.check_for_update_account_status();
  const second = user.check_for_update_account_status();
  const rejected = MicroBlogApi.get_bookmarks();
  finish(response(200, {...alice, token: 'renewed'}));
  await Promise.all([check, second, rejected]);
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(Auth.selected_user.token()).toBe('renewed');
  expect(JSON.parse(keychain.get('Tokens')).tokens[0].token).toBe('renewed');
  await MicroBlogApi.fetch_notebooks();
  expect(global.fetch.mock.calls[2][1].headers.Authorization).toBe(
    'Bearer renewed',
  );
});

it('ignores a late rejection after switching accounts', async () => {
  let finish;
  global.fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const pending = MicroBlogApi.get_tags();
  await Auth.handle_new_login(bob);
  finish(response(401, 'Invalid token'));
  await pending;
  expect(Auth.selected_user.token()).toBe(bob.token);
  expect(Auth.expired_username).toBeNull();
});

it('does not clear cached notes after a failed search page', async () => {
  global.fetch
    .mockResolvedValueOnce(response(200, {items: [{id: 1}]}))
    .mockRejectedValueOnce(new Error('offline'));
  expect(await MicroBlogApi.fetch_all_notes_for_notebook(2, 1)).toBe(API_ERROR);
});

it('uses the same rejection handling on Micro.blog Micropub reads and writes only', async () => {
  global.fetch.mockResolvedValue(response(401, 'Invalid token'));
  expect(
    await MicroPubApi.get_config({
      ...alice,
      endpoint: 'https://example.org/micropub',
    }),
  ).toBe(FETCH_ERROR);
  expect(Auth.is_logged_in()).toBe(true);
  expect(
    await MicroPubApi.send_entry(
      {...alice, endpoint},
      'example',
      'bookmark-of',
    ),
  ).toBe(POST_ERROR);
  expect(Auth.expired_username).toBe('alice');
  expect(Alert.alert).not.toHaveBeenCalled();
  await Auth.handle_new_login(alice);
  expect(await MicroPubApi.get_config({...alice, endpoint})).toBe(FETCH_ERROR);
  expect(Auth.expired_username).toBe('alice');
});

it('keeps only the notes key during reauthentication and restores it for the same user', async () => {
  await Tokens.add_new_secret_token(alice.username, 'notes-key');
  await Tokens.set_temp_secret_token('partial-key');
  await Auth.expire_session(alice.token);
  expect(Tokens.temp_secret_token).toBeNull();
  expect(JSON.parse(keychain.get('Tokens'))).toEqual({
    tokens: [{username: 'alice', type: 'secret', token: 'notes-key'}],
  });
  await Auth.hydrate();
  expect(Auth.expired_username).toBe('alice');
  expect(Auth.selected_user).toBeNull();
  await Auth.handle_new_login({...alice, token: 'updated'});
  expect(Auth.selected_user.secret_token()).toBe('notes-key');
  expect(Auth.expired_username).toBeNull();
});

it('cleans out the expired account when a different user signs in', async () => {
  await Tokens.add_new_secret_token(alice.username, 'notes-key');
  await Auth.expire_session(alice.token);
  await Auth.handle_new_login(bob);
  expect(Tokens.tokens.map(token => token.username)).toEqual(['bob']);
  expect(Auth.selected_user.username).toBe('bob');
  expect(Auth.expired_username).toBeNull();
});

it('signs out one account without clearing the other account or its key', async () => {
  await Tokens.add_new_secret_token(alice.username, 'notes-key');
  await Auth.handle_new_login(bob);
  await Tokens.add_new_secret_token(bob.username, 'other-key');
  await Auth.logout_user();
  expect(Auth.selected_user.username).toBe('alice');
  expect(Auth.selected_user.secret_token()).toBe('notes-key');
  expect(
    JSON.parse(keychain.get('Tokens')).tokens.map(t => t.username),
  ).toEqual(['alice', 'alice']);
  expect(await AsyncStorage.getItem('Auth')).not.toContain('bob');
  await Auth.hydrate();
  expect(Auth.users).toHaveLength(1);
});

it('clears all account and editor state without a delayed snapshot bringing it back', async () => {
  await Tokens.add_new_secret_token('alice', 'key');
  await Tokens.set_temp_secret_token('temporary');
  await Login.set_input_value('person@example.org');
  await App.set_search_query('private');
  await App.set_unsaved_note(true);
  await Posting.hydrate('draft', 12, true);
  await Auth.selected_user.set_selected_tag('private');
  await Auth.logout_user();
  await jest.advanceTimersByTimeAsync(2000);
  expect(Auth.is_logged_in()).toBe(false);
  expect(Auth.users).toHaveLength(0);
  expect(Auth.selected_user).toBeNull();
  expect(keychain.has('Tokens')).toBe(false);
  expect(await AsyncStorage.getItem('Auth')).toBeNull();
  expect(Tokens.temp_secret_token).toBeNull();
  expect(Tokens.tokens).toHaveLength(0);
  expect(Login.input_value).toBe('');
  expect(App.search_query).toBe('');
  expect(App.has_unsaved_note).toBe(false);
  expect(Posting.note_text).toBe('');
  expect(Posting.is_shared).toBe(false);
  expect(Posting.note_id).toBeNull();
});

it('signs out all accounts including the last remaining one', async () => {
  await Auth.handle_new_login(bob);
  await Auth.handle_new_login({username: 'casey', token: 'third'});
  await Auth.logout_all_user();
  expect(Auth.users).toHaveLength(0);
  expect(keychain.has('Tokens')).toBe(false);
  expect(await AsyncStorage.getItem('Auth')).toBeNull();
});

it('does not resurrect a key when iCloud finishes after sign-out', async () => {
  let finish;
  NativeModules.MBNotesCloudModule = {
    getNotesKey: () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  };
  const pending = Auth.selected_user.check_for_exisence_of_secret_token();
  await Auth.logout_user();
  finish('key');
  await pending;
  expect(Tokens.tokens).toHaveLength(0);
  expect(SheetManager.show).not.toHaveBeenCalled();
});

it('keeps a failed note in memory only and restores it to its own notebook', async () => {
  const notebook = {id: 7, title: 'Notebook', username: 'alice'};
  await Auth.logout_user();
  await Auth.handle_new_login({
    ...alice,
    notebooks: [notebook],
    selected_notebook: 7,
  });
  await Tokens.add_new_secret_token('alice', 'key');
  await Posting.hydrate('draft content', 12, true);
  global.fetch.mockResolvedValue(response(401, 'Invalid token'));
  await Posting.send_note();
  expect(Auth.expired_username).toBe('alice');
  expect(JSON.stringify(getSnapshot(Auth))).not.toContain('draft content');
  expect(Posting.note_text).toBe('');
  expect(Alert.alert).not.toHaveBeenCalled();
  await Auth.handle_new_login({...alice, notebooks: [notebook]});
  Auth.restore_draft();
  expect(Posting.note_text).toBe('draft content');
  expect(Posting.note_id).toBe(12);
  expect(Auth.selected_user.selected_notebook.id).toBe(7);
});

it('renders a single prompt and lets an expired user explicitly sign out', async () => {
  await Tokens.add_new_secret_token(alice.username, 'key');
  await Auth.expire_session(alice.token);
  let screen;
  await act(async () => {
    screen = create(<LoginScreen />);
  });
  expect(JSON.stringify(screen.toJSON())).toContain(
    'Your session for @alice has expired. Please sign in again.',
  );
  const signOut = screen.root
    .findAllByType(Button)
    .find(button => button.props.title === 'Sign Out');
  await act(async () => signOut.props.onPress());
  expect(JSON.stringify(screen.toJSON())).not.toContain('alice');
  expect(keychain.has('Tokens')).toBe(false);
  expect(await AsyncStorage.getItem('Auth')).toBeNull();
  act(() => screen.unmount());
});

it('signs out after expiry without losing another signed-in account', async () => {
  await Auth.handle_new_login(bob);
  await Tokens.add_new_secret_token('bob', 'other-key');
  await Auth.expire_session(bob.token);
  expect(Auth.selected_user).toBeNull();
  await Auth.logout_user();
  expect(Auth.expired_username).toBeNull();
  expect(Auth.selected_user.username).toBe('alice');
  expect(keychain.get('Tokens')).not.toContain('bob');
});

it('ignores a verification that finishes after the user signs out', async () => {
  let finish;
  global.fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const check = Auth.selected_user.check_for_update_account_status();
  await Auth.logout_user();
  finish(response(200, {...alice, token: 'too-late'}));
  await check;
  expect(Tokens.tokens).toHaveLength(0);
  expect(Auth.expired_username).toBeNull();
});

it('does not let a pending login undo an explicit sign-out', async () => {
  await Auth.expire_session(alice.token);
  let finish;
  global.fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const login = Login.trigger_login_from_url(
    'strata://signin/' + 'A'.repeat(32),
  );
  await Auth.logout_user();
  finish(response(200, alice));
  await login;
  expect(Auth.selected_user).toBeNull();
  expect(Tokens.tokens).toHaveLength(0);
  expect(Login.is_loading).toBe(false);
});

it('waits for a pending secure-storage write before deleting the last account', async () => {
  let finish;
  SFInfo.setItem.mockImplementationOnce(
    (key, data) =>
      new Promise(resolve => {
        finish = () => {
          keychain.set(key, data);
          resolve();
        };
      }),
  );
  await Tokens.add_new_secret_token('alice', 'key');
  const logout = Auth.logout_user();
  finish();
  await logout;
  expect(keychain.has('Tokens')).toBe(false);
});

it('does not treat successful empty Micropub creates as errors', async () => {
  global.fetch.mockResolvedValue(response(201, ''));
  expect(
    await MicroPubApi.send_entry(
      {...alice, endpoint},
      'example',
      'bookmark-of',
    ),
  ).toBe(true);
  expect(Alert.alert).not.toHaveBeenCalled();
});

it('drops stale account data and asks for sign-in when the active credential is missing', async () => {
  await Auth.handle_new_login(bob);
  const record = JSON.parse(keychain.get('Tokens'));
  record.tokens = record.tokens.filter(token => token.username !== 'bob');
  record.tokens.push({type: 'secret', username: 'orphan', token: 'old-secret'});
  record.temp_secret_token = 'old-input';
  keychain.set('Tokens', JSON.stringify(record));
  await Auth.hydrate();
  expect(Auth.expired_username).toBe('bob');
  expect(Auth.selected_user).toBeNull();
  expect(Auth.users.map(user => user.username)).toEqual(['alice']);
  expect(keychain.get('Tokens')).not.toContain('old-');
  expect(await AsyncStorage.getItem('Auth')).not.toContain('"username":"bob"');
});

it('preserves stored data when secure storage is temporarily unavailable', async () => {
  const before = await AsyncStorage.getItem('Auth');
  SFInfo.getItem.mockRejectedValueOnce(new Error('unavailable'));
  await Auth.hydrate();
  expect(await AsyncStorage.getItem('Auth')).toBe(before);
  expect(SFInfo.deleteItem).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledTimes(1);
});

it('never persists draft keys or app credentials in the account cache', async () => {
  await Tokens.set_temp_secret_token('partial-key');
  await jest.advanceTimersByTimeAsync(2000);
  expect(keychain.get('Tokens')).not.toContain('partial-key');
  expect(await AsyncStorage.getItem('Auth')).not.toContain(alice.token);
});

it('cleans up after a late successful response to a signed-out account', async () => {
  let finish;
  global.fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const loading = Auth.selected_user.fetch_notebooks();
  await Auth.logout_user();
  finish(response(200, {items: [{id: 2, title: 'Old notes'}]}));
  await loading;
  expect(Auth.users).toHaveLength(0);
  expect(await AsyncStorage.getItem('Auth')).toBeNull();
});

it('uses the renewed token to load notebooks and related data', async () => {
  global.fetch.mockImplementation(async url => {
    if (url.includes('/account/verify'))
      return response(200, {...alice, token: 'new-token'});
    if (url.includes('bookmarks/tags')) return response(200, []);
    if (url.includes('micropub')) return response(503, 'unavailable');
    return response(200, {
      items: url.endsWith('notebooks') ? [{id: 2, title: 'Notebook'}] : [],
    });
  });
  await Auth.selected_user.hydrate();
  expect(Auth.selected_user.selected_notebook.title).toBe('Notebook');
  for (const [, options] of global.fetch.mock.calls.slice(1)) {
    expect(options.headers.Authorization).toBe('Bearer new-token');
  }
});
