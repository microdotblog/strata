import {
  types,
  flow,
  applySnapshot,
  getSnapshot,
  onSnapshot,
  destroy,
} from 'mobx-state-tree';
import {Alert, Keyboard, Platform} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-simple-toast';
import {SheetManager} from 'react-native-actions-sheet';

import App from './App';
import Login from './Login';
import Posting from './Posting';
import User from './models/User';
import Tokens from './Tokens';
import {flushAuth, scheduleAuth} from '../utils/snapshots';

const Auth = types
  .model('Auth', {
    users: types.optional(types.array(User), []),
    selected_user: types.maybeNull(types.reference(User)),
    expired_username: types.maybeNull(types.string),
    is_selecting_user: types.optional(types.boolean, true),
    did_load_one_or_more_webviews: types.optional(types.boolean, false),
  })
  .volatile(() => ({pending_note: null}))
  .actions(self => {
    function resetSession() {
      SheetManager.hideAll();
      Keyboard.dismiss();
      Login.reset();
      Posting.reset();
      Tokens.set_temp_secret_token();
      App.reset_account_state();
      self.did_load_one_or_more_webviews = false;
    }

    function removeAccount(user, expired = false) {
      const serviceIds = user.posting?.services.map(service => service.id);
      if (user === self.selected_user) {
        self.selected_user = null;
        resetSession();
      }
      Tokens.destroy_token(user.username, serviceIds, expired);
      destroy(user);
    }

    // Let the two snapshot listeners run before flushing the debounced cache.
    async function persist() {
      await Promise.resolve();
      await flushAuth(getSnapshot(self));
    }

    return {
      hydrate: flow(function* () {
        let snapshot;
        try {
          const data = yield AsyncStorage.getItem('Auth');
          if (!data) {
            yield self.destroy_all_auth_data();
            return false;
          }
          snapshot = JSON.parse(data);
          yield Tokens.hydrate(snapshot);
        } catch (error) {
          Alert.alert(
            'Unable to load your account',
            'Please reopen Strata and try again.',
          );
          return false;
        }
        const users = snapshot.users.filter(user =>
          Tokens.token_for_username(user.username),
        );
        const selected = users.find(
          user => user.username === snapshot.selected_user,
        );
        const expired_username =
          snapshot.expired_username ||
          (!selected ? snapshot.selected_user : null);
        const selected_user = expired_username
          ? null
          : (selected || users[0])?.username;
        applySnapshot(self, {
          ...snapshot,
          users,
          expired_username,
          selected_user: selected_user ?? null,
          is_selecting_user: !selected_user,
        });
        if (users.length !== snapshot.users.length) {
          yield persist();
        }
        return self.is_logged_in();
      }),

      destroy_all_auth_data: flow(function* () {
        resetSession();
        self.pending_note = null;
        applySnapshot(self, {});
        Tokens.destroy_all_token_data();
        yield persist();
      }),

      handle_new_login: flow(function* (data) {
        if (!data?.username || !data?.token) {
          return false;
        }
        if (
          self.selected_user &&
          self.selected_user.username !== data.username
        ) {
          resetSession();
          self.pending_note = null;
        }
        if (self.expired_username && self.expired_username !== data.username) {
          self.pending_note = null;
          Tokens.destroy_token(self.expired_username);
        }
        self.expired_username = null;
        Tokens.add_new_token(data.username, data.token);
        let user = self.user_from_username(data.username);
        if (!user) {
          user = User.create(data);
          self.users.push(user);
        }
        self.selected_user = user;
        self.is_selecting_user = false;
        Keyboard.dismiss();
        // The newly mounted Notes screen hydrates this account once.
        App.check_current_user_can_use_notes();
        yield persist();
        return true;
      }),

      select_user(user) {
        if (!user?.token() || user === self.selected_user) {
          return;
        }
        resetSession();
        self.selected_user = user;
        self.is_selecting_user = false;
        setTimeout(
          () => {
            if (user === self.selected_user) {
              Toast.showWithGravity(
                `You're now logged in as @${user.username}`,
                Toast.SHORT,
                Toast.CENTER,
              );
            }
          },
          Platform.OS === 'ios' ? 350 : 0,
        );
      },

      expire_session: flow(function* (token) {
        const user = self.selected_user;
        if (!token || user?.token() !== token) {
          return;
        }
        // The draft stays in memory and is never part of the stored snapshot.
        if (
          Posting.note_text &&
          (App.has_unsaved_note || Posting.is_sending_note)
        ) {
          self.pending_note = {
            username: user.username,
            notebook_id: user.selected_notebook?.id,
            text: Posting.note_text,
            id: Posting.note_id,
            shared: Posting.is_shared,
          };
        }
        self.expired_username = user.username;
        // Retain the notes key for reauthentication, without switching accounts.
        removeAccount(user, true);
        self.is_selecting_user = true;
        yield persist();
      }),

      restore_draft() {
        const draft = self.pending_note;
        const user = self.selected_user;
        if (!draft || draft.username !== user?.username) return;
        const notebook = user.notebooks.find(
          item => item.id === draft.notebook_id,
        );
        if (!notebook) return;
        self.pending_note = null;
        user.set_selected_notebook(notebook);
        Posting.hydrate(draft.text, draft.id, draft.shared);
        App.navigate_to_screen(draft.id == null ? 'NewNote' : 'EditNote');
        App.set_unsaved_note(true);
      },

      logout_user: flow(function* (user = self.selected_user) {
        if (user && !self.users.includes(user)) return;
        if (
          !self.users.length ||
          (user && self.users.length === 1 && !self.expired_username)
        ) {
          yield self.destroy_all_auth_data();
          return;
        }
        if (user) {
          if (self.pending_note?.username === user.username)
            self.pending_note = null;
          removeAccount(user);
        } else if (self.expired_username) {
          resetSession();
          self.pending_note = null;
          Tokens.destroy_token(self.expired_username);
          self.expired_username = null;
        }
        if (!self.selected_user && !self.expired_username) {
          self.selected_user = self.users[0];
          self.is_selecting_user = false;
        }
        yield persist();
      }),

      logout_all_user() {
        return self.destroy_all_auth_data();
      },
    };
  })
  .views(self => ({
    is_logged_in() {
      return !!self.selected_user?.token();
    },

    all_users_except_current() {
      return self.users.filter(user => user !== self.selected_user);
    },

    user_from_username(username) {
      return self.users.find(user => user.username === username);
    },
  }))
  .create();

onSnapshot(Auth, scheduleAuth);

export default Auth;
