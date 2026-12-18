import {types, flow, applySnapshot, destroy, onSnapshot} from 'mobx-state-tree';
import SFInfo from 'react-native-sensitive-info';
import Token from './models/Token';
import App from './App';
import {saveTokens} from '../utils/snapshots';

const Tokens = types
  .model('Tokens', {
    tokens: types.optional(types.array(Token), []),
  })
  .volatile(() => ({temp_secret_token: null}))
  .actions(self => ({
    hydrate: flow(function* (accounts) {
      const data = yield SFInfo.getItem('Tokens', {});
      const stored = data ? JSON.parse(data) : {};
      // The account list and the credentials live in different stores. If
      // sign-out was interrupted, drop credentials with no remaining owner.
      const users = accounts.users.filter(user =>
        stored.tokens?.some(
          token =>
            token.username === user.username &&
            token.type === 'user' &&
            token.token,
        ),
      );
      const tokens = (stored.tokens || []).filter(token => {
        if (token.username && token.username === accounts.expired_username) {
          return token.type === 'secret';
        }
        return (
          users.some(
            user =>
              user.username === token.username ||
              (token.service_id &&
                user.posting?.services?.some(
                  service => service.id === token.service_id,
                )),
          ) ||
          (token.type === 'secret' && token.username === accounts.selected_user)
        );
      });
      self.temp_secret_token = null;
      applySnapshot(self, {tokens});
      if (data && !tokens.length) yield saveTokens({tokens: []});
    }),

    destroy_all_token_data() {
      self.temp_secret_token = null;
      if (!self.tokens.length) return saveTokens({tokens: []});
      self.tokens.clear();
    },

    add_new_token: flow(function* (username, token) {
      console.log('Tokens:add_new_token', username);
      const existing_token = self.tokens.find(
        t => t.username === username && t.type === 'user',
      );
      if (existing_token != null) {
        // There might be an existing token for a given user, but the token changed.
        // Destroying it so we can create a new one as the identifier is tied to the token.
        destroy(existing_token);
      }
      const new_token = Token.create({token: token, username: username});
      self.tokens.push(new_token);
      return new_token;
    }),

    destroy_token(username, serviceIds = [], keepSecret = false) {
      self.tokens.replace(
        self.tokens.filter(token => {
          if (token.username === username) {
            return keepSecret && token.type === 'secret';
          }
          return !token.service_id || !serviceIds.includes(token.service_id);
        }),
      );
      self.temp_secret_token = null;
    },

    destroy_token_for_service_id: flow(function* (service_id) {
      console.log('Tokens:destroy_token_for_service_id', service_id);
      const existing_token = self.tokens.find(
        t => t.service_id === service_id && t.type === 'service',
      );
      if (existing_token != null) {
        destroy(existing_token);
      }
    }),

    destroy_secret_token: flow(function* (username) {
      console.log('Tokens:destroy_secret_token', username);
      const tokens_to_destroy = self.tokens.filter(
        t => t.username === username && t.type === 'secret',
      );
      tokens_to_destroy.forEach(token => destroy(token));
      self.temp_secret_token = null;
    }),

    set_temp_secret_token: flow(function* (token = null) {
      self.temp_secret_token = token;
    }),

    set_temp_secret_token_from_url: flow(function* (url) {
      console.log('Tokens:set_temp_secret_token_from_url');
      const token = url.split('/qrcode/')[1];
      if (token) {
        self.temp_secret_token = token;
      }
    }),

    add_new_secret_token: flow(function* (username, secret_token = null) {
      secret_token = (secret_token ?? self.temp_secret_token)?.replace(
        /^mkey/,
        '',
      );
      if (!secret_token) return false;
      console.log('Tokens:add_new_secret_token', username);
      const existing_token = self.secret_token_for_username(username);
      if (existing_token != null) {
        // There might be an existing secret token for a given user, but the token changed.
        // Destroying it so we can create a new one as the identifier is tied to the token.
        destroy(existing_token);
      }
      const new_token = Token.create({
        token: secret_token,
        username: username,
        type: 'secret',
      });
      self.tokens.push(new_token);
      self.temp_secret_token = null;
      App.close_sheet('secret-key-prompt-sheet');
      return new_token;
    }),
  }))
  .views(self => ({
    token_for_username(username, type = 'user') {
      return self.tokens.find(t => t.username === username && t.type === type);
    },

    secret_token_for_username(username, type = 'secret') {
      return self.tokens.find(t => t.username === username && t.type === type);
    },

    token_for_service_id(service_id) {
      return self.tokens.find(t => t.service_id === service_id);
    },
  }))
  .create();

onSnapshot(Tokens, saveTokens);

export default Tokens;
