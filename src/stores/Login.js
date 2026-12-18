import { flow, types, applySnapshot } from 'mobx-state-tree';
import MicroBlogApi, {
  LOGIN_SUCCESS,
  LOGIN_ERROR,
  LOGIN_INCORRECT,
  LOGIN_TOKEN_INVALID,
  REDIRECT_URL,
} from '../api/MicroBlogApi';
import StringChecker from './../utils/string_checker';
import { Alert, Platform } from 'react-native';
import Auth from './Auth';
import { SheetManager } from "react-native-actions-sheet";

let loginAttempt = 0;

const Login = types.model('Login', {
  input_value: types.optional(types.string, ""),
  is_loading: types.optional(types.boolean, false),
  message: types.maybeNull(types.string),
  show_error: types.optional(types.boolean, false),
  error_message: types.maybeNull(types.string),
  did_trigger_login_from_url: types.optional(types.boolean, false)
})
  .actions(self => ({

    set_input_value: flow(function*(value) {
      self.input_value = value
      if (self.show_error) {
        self.reset_errors()
      }
    }),

    trigger_login_from_url: flow(function* (url) {
      if (!self.isSignInUrl(url) || self.is_loading) {
        return;
      }
      if (self.message) {
        SheetManager.hide('login-message-sheet');
        self.message = null;
      }

      // Email links use one-time codes. Keep them out of the email field.
      const code = url.slice(REDIRECT_URL.length);
      if (!/^(?:[A-F0-9]{32}|[A-F0-9]{20})$/.test(code)) {
        Alert.alert('Invalid sign-in link', 'Please request a new email.');
        return;
      }
      self.did_trigger_login_from_url = true;
      yield self.trigger_login(code);
    }),

    trigger_login: flow(function* (code = null) {
      if (self.is_loading || (!code && !self.can_submit())) {
        return;
      }
      const attempt = ++loginAttempt;
      self.is_loading = true;
      self.message = null;
      self.reset_errors();
      try {
        if (code || self.is_valid_token()) {
          yield self.login_with_token(code);
        } else {
          yield self.login_with_email();
        }
      } catch (error) {
        if (attempt === loginAttempt) {
          Alert.alert('Unable to sign in', 'Please try again.');
        }
      } finally {
        if (attempt === loginAttempt) {
          self.is_loading = false;
        }
      }
    }),

    login_with_email: flow(function*() {
      const attempt = loginAttempt;
      const login = yield MicroBlogApi.login_with_email(self.input_value);
      if (attempt !== loginAttempt) return;
      console.log("LOGIN:trigger_login:email_login:login", login)
      if (login === LOGIN_SUCCESS) {
        console.log("LOGIN:trigger_login:email_login:SUCCESS")
        self.message = `Email sent! Check your email on this device and tap the "Open in Strata for ${Platform.OS === 'ios' ? "iOS" : "Android"}" button.`
        SheetManager.show("login-message-sheet")
      }
      else if (login === LOGIN_INCORRECT) {
        self.show_error = true
        self.error_message = "Your sign in details were incorrect. Please double check and try again."
        Alert.alert("Wrong details", self.error_message)
      }
      else {
        self.show_error = true
        self.error_message = "An error occured whilst trying to sign you in. Please try again."
        Alert.alert("Ooops", self.error_message)
      }
    }),

    login_with_token: flow(function* (code = null) {
      const attempt = loginAttempt;
      const login = yield MicroBlogApi.login_with_token(code || self.input_value);
      if (attempt !== loginAttempt) return;
      if (login !== LOGIN_ERROR && login !== LOGIN_TOKEN_INVALID) {
        console.log("LOGIN:trigger_login:login_with_token:login:SUCCESS")
        const result = yield Auth.handle_new_login(login);
        if (attempt !== loginAttempt) return;
        if (result) {
          // THIS IS ALWAYS TRUE FOR NOW 😇
          // TODO: Nothing?
          self.reset()
        }
        else {
          self.show_error = true
          self.error_message = "An error occured whilst trying to sign you in. Please try again."
          Alert.alert("Ooops", self.error_message)
        }
      }
      else if (login === LOGIN_TOKEN_INVALID) {
        self.show_error = true;
        self.error_message = code
          ? 'This link is invalid or expired. Please request a new email.'
          : 'Please check your app token and try again.';
        Alert.alert(code ? 'Invalid sign-in link' : 'Invalid token', self.error_message);
      }
      else {
        self.show_error = true
        self.error_message = "An error occured whilst trying to sign you in. Please try again."
        Alert.alert("Ooops", self.error_message)
      }
    }),

    reset_errors: flow(function*() {
      console.log("LOGIN:reset_errors")
      self.show_error = false
      self.error_message = null
    }),

    reset: flow(function*() {
      loginAttempt++;
      applySnapshot(self, {})
    }),

  }))
  .views(self => ({

    isSignInUrl(url) {
      return typeof url === 'string' && url.startsWith(REDIRECT_URL);
    },

    is_valid_email_address() {
      return StringChecker._validate_email(self.input_value)
    },

    is_valid_token() {
      return StringChecker._validate_is_token(self.input_value)
    },

    credentials_seem_valid() {
      return this.is_valid_token() || this.is_valid_email_address()
    },

    can_submit() {
      return !self.is_loading && this.credentials_seem_valid();
    }

  }))
  .create();

export default Login;
