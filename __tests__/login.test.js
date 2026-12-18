/* eslint-env jest */
import {Alert} from 'react-native';
import {SheetManager} from 'react-native-actions-sheet';
import MicroBlogApi, {
  LOGIN_SUCCESS,
  LOGIN_TOKEN_INVALID,
} from '../src/api/MicroBlogApi';
import Auth from '../src/stores/Auth';
import Login from '../src/stores/Login';

jest.mock('../src/stores/Auth', () => ({handle_new_login: jest.fn()}));
jest.mock('react-native-actions-sheet', () => ({
  SheetManager: {hide: jest.fn(), show: jest.fn()},
}));

const code = '0123456789ABCDEF'.repeat(2);
const token = '0123456789ABCDEF0123';
const email = 'example@example.org';
const account = {username: 'example', token};

beforeEach(async () => {
  await Login.reset();
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(MicroBlogApi, 'login_with_token').mockResolvedValue(account);
  Auth.handle_new_login.mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('exchanges the link code once without putting it in the email field', async () => {
  await Login.set_input_value(email);
  const link = 'strata://signin/' + code;
  const first = Login.trigger_login_from_url(link);
  expect(Login.input_value).toBe(email);
  expect(Login.can_submit()).toBe(false);
  await Login.trigger_login_from_url(link);
  await first;
  expect(MicroBlogApi.login_with_token).toHaveBeenCalledTimes(1);
  expect(MicroBlogApi.login_with_token).toHaveBeenCalledWith(code);
  expect(Auth.handle_new_login).toHaveBeenCalledWith(account);
  expect(Login.input_value).toBe('');
});

it('keeps the email available for a new request if the link expired', async () => {
  await Login.set_input_value(email);
  MicroBlogApi.login_with_token.mockResolvedValueOnce(LOGIN_TOKEN_INVALID);
  await Login.trigger_login_from_url('strata://signin/' + code);
  expect(Alert.alert).toHaveBeenCalledWith(
    'Invalid sign-in link',
    expect.stringContaining('expired'),
  );
  expect(Auth.handle_new_login).not.toHaveBeenCalled();
  expect(Login.input_value).toBe(email);
  expect(Login.can_submit()).toBe(true);
});

it('rejects malformed codes and ignores unrelated URLs', async () => {
  await Login.trigger_login_from_url('strata://note?text=/signin/' + code);
  expect(Alert.alert).not.toHaveBeenCalled();
  await Login.trigger_login_from_url('strata://signin/' + 'Z'.repeat(32));
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(MicroBlogApi.login_with_token).not.toHaveBeenCalled();
});

it('still accepts manually entered app tokens', async () => {
  await Login.set_input_value(token);
  await Login.trigger_login();
  expect(MicroBlogApi.login_with_token).toHaveBeenCalledWith(token);
  expect(Auth.handle_new_login).toHaveBeenCalledWith(account);
});

it('closes the email confirmation sheet when the link opens', async () => {
  await Login.set_input_value(email);
  jest.spyOn(MicroBlogApi, 'login_with_email').mockResolvedValue(LOGIN_SUCCESS);
  await Login.trigger_login();
  expect(SheetManager.show).toHaveBeenCalledWith('login-message-sheet');
  await Login.trigger_login_from_url('strata://signin/' + code);
  expect(SheetManager.hide).toHaveBeenCalledWith('login-message-sheet');
});
