import {types, flow, applySnapshot} from 'mobx-state-tree';
import { Platform, Alert, Linking } from 'react-native'
import MicroBlogApi, { POST_ERROR } from '../api/MicroBlogApi'
import Auth from './Auth'
import App from './App';
import Clipboard from '@react-native-clipboard/clipboard'
import CryptoUtils from '../utils/crypto';

const Posting = types.model('Posting', {
  note_text: types.optional(types.string, ""),
  is_sending_note: types.optional(types.boolean, false),
  is_shared: types.optional(types.boolean, false),
  note_id: types.maybeNull(types.number),
  text_selection: types.optional(
    types.model('Selection', {
      start: types.optional(types.number, 0),
      end: types.optional(types.number, 0),
    }), { start: 0, end: 0 }
  ),
  note_request_id: types.optional(types.number, new Date().getTime()),
  text_selection_flat: types.optional(types.string, "")
})
  .actions(self => ({

    hydrate: flow(function*(note_text = "", note_id = null, is_shared = false) {
      console.log("Posting:hydrate", note_id)
      self.note_request_id = new Date().getTime()
      if (note_id !== self.note_id || self.note_text === "" || self.is_shared != is_shared) {
        self.note_text = note_text
        self.note_id = note_id
        self.is_shared = is_shared
      }
      self.is_sending_note = false
      self.text_selection_flat = ""
    }),

    reset() {
      applySnapshot(self, {});
    },

    set_note_text: flow(function*(value) {
      self.note_text = value;
      App.set_unsaved_note(true);
    }),

    set_note_text_from_typing: flow(function*(value) {
      self.note_text = value;
      App.set_unsaved_note(true);
    }),

    return_encrypted_note_text: flow(function*(text) {
      if (text && Auth.selected_user.secret_token()) {
        try {
          const encryptedText = yield CryptoUtils.encrypt(text, Auth.selected_user.secret_token())
          return encryptedText
        } catch (error) {
          console.error("Encryption failed:", error)
          return null
        }
      } else {
        return null
      }
    }),

    send_note: flow(function* () {
      if (self.is_sending_note || !self.posting_button_enabled()) return;
      const user = Auth.selected_user;
      const notebook = user.selected_notebook;
      self.is_sending_note = true;
      try {
        const text = self.is_shared
          ? self.note_text
          : yield self.return_encrypted_note_text(self.note_text);
        if (Auth.selected_user !== user) return;
        if (text == null) {
          Alert.alert('Error Saving Note', 'Could not create note. Please try again.');
          return;
        }
        const data = yield MicroBlogApi.post_note(
          text, user.token(), notebook?.id, self.note_id, !self.is_shared,
        );
        if (Auth.selected_user !== user) return;
        if (data === POST_ERROR) {
          Alert.alert('Error Saving Note', 'Could not save note. Please try again.');
          return;
        }
        notebook?.fetch_notes(self.note_id);
        self.reset();
        App.set_unsaved_note(false);
        App.go_back();
      } finally {
        if (Auth.selected_user === user) self.is_sending_note = false;
      }
    }),

    handle_text_action: flow(function*(action) {
      console.log("Posting:handle_text_action", action)
      const is_link = action === "[]"
      if (is_link) {
        action = "[]()"
        let has_web_url = null
        let url = null
        if (Platform.OS === "ios") {
          has_web_url = yield Clipboard.hasWebURL()
        }
        else {
          url = yield Clipboard.getString()
          has_web_url = yield Linking.canOpenURL(url)
          // I'm using this as a fallback, as Android sometimes doesn't know that it can open a URL.
          if (!has_web_url) {
            has_web_url = url.startsWith("http://") || url.startsWith("https://")
          }
        }
        console.log("HAS WEB URL", url, has_web_url)
        if (has_web_url) {
          if (url === null) {
            url = yield Clipboard.getString()
          }
          action = `[](${url})`
          console.log("TEXT OPTION", action)
          self.note_text = self.note_text.InsertTextStyle(action, self.text_selection, true, url)
        }
        else {
          self.note_text = self.note_text.InsertTextStyle(action, self.text_selection, true)
        }
      }
      else {
        self.note_text = self.note_text.InsertTextStyle(action, self.text_selection, is_link)
      }

      var new_pos = self.text_selection.end;
      if (is_link) {
        new_pos += (action.length - 1);
      }
      else {
        new_pos += (action.length * 2);
      }
      self.text_selection = { start: new_pos, end: new_pos };
      self.text_selection_flat = `${new_pos} ${new_pos}`;
    }),

    set_text_selection: flow(function*(selection) {
      self.text_selection = selection
    }),

  }))
  .views(self => ({

    posting_enabled() {
      const { selected_user } = Auth
      return selected_user?.token() != null && selected_user.secret_token() != null
    },

    posting_button_enabled() {
      return this.posting_enabled() && self.note_text.length > 0
    }

  }))
  .create({})

export default Posting;
