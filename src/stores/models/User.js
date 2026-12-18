import {types, flow, destroy, getRoot, isAlive} from 'mobx-state-tree';
import {verifySession} from '../../api/session';
import Tokens from './../Tokens';
import Notebook from './Notebook';
import App from './../App';
import MicroBlogApi, { API_ERROR, DELETE_ERROR, POST_ERROR, LOGIN_TOKEN_INVALID, LOGIN_ERROR } from '../../api/MicroBlogApi';
import { Alert, NativeModules, Platform } from 'react-native';
import { SheetManager } from 'react-native-actions-sheet';
import { Bookmark } from './Bookmark';
import Highlight from './Highlight';
import Posting from './Posting';

function isCurrent(user) {
  return isAlive(user) && getRoot(user).selected_user === user;
}

const User = types.model('User', {
  username: types.identifier,
  avatar: types.maybeNull(types.string),
  has_site: types.optional(types.boolean, false),
  default_site: types.maybeNull(types.string),
  is_premium: types.maybeNull(types.boolean),
  notebooks: types.optional(types.array(Notebook), []),
  selected_notebook: types.maybeNull(types.reference(Notebook)),
  is_saving_new_notebook: types.optional(types.boolean, false),
  is_syncing_with_icloud: types.optional(types.boolean, false),
  plan: types.maybeNull(types.string),
  bookmarks: types.optional(types.array(Bookmark), []),
  last_bookmark_fetch: types.optional(types.Date, new Date),
  highlights: types.optional(types.array(Highlight), []),
  tags: types.optional(types.array(types.string), []),
  recent_tags: types.optional(types.array(types.string), []),
  posting: types.maybeNull(Posting),
  selected_tag: types.maybeNull(types.string),
  selected_bookmark: types.maybeNull(types.safeReference(Bookmark))
})
  .actions(self => ({

    hydrate: flow(function*() {
      console.log("User:hydrate", self.username)
      self.is_saving_new_notebook = false
      self.is_syncing_with_icloud = false
      if (self.token()) {
        yield self.check_for_update_account_status();
        if (!isCurrent(self)) return;
        yield self.fetch_notebooks();
        if (!isCurrent(self)) return;
        self.fetch_highlights()
        self.fetch_bookmarks()
        self.fetch_tags()
        
        if(self.posting == null){
          self.posting = Posting.create({username: self.username})
        }
        else {
          self.posting.hydrate()
        }
      }

    }),

    check_for_update_account_status: flow(function* () {
      const token = self.token();
      if (!token || !isCurrent(self)) return;
      const auth = getRoot(self);
      const status = yield verifySession(token, async () => {
        const data = await MicroBlogApi.login_with_token(token);
        if (!isAlive(self) || self.token() !== token) return LOGIN_ERROR;
        if (data === LOGIN_TOKEN_INVALID) {
          await auth.expire_session(token);
        } else if (data?.username === self.username && data.token && data.token !== token) {
          await Tokens.add_new_token(self.username, data.token);
        }
        return data;
      });
      if (isCurrent(self) && status?.username === self.username && self.token() === status.token) {
        self.is_premium = status.is_premium;
        self.plan = status.plan;
        if (!self.can_use_notes()) App.check_current_user_can_use_notes();
      }
    }),

    check_for_exisence_of_secret_token: flow(function* () {
      if (!isCurrent(self) || !self.can_use_notes() || self.secret_token()) return;
      let key;
      if (Platform.OS === 'ios') {
        self.is_syncing_with_icloud = true;
        try {
          key = yield NativeModules.MBNotesCloudModule.getNotesKey();
        } catch (error) {
          // Fall back to manual key entry when iCloud is unavailable.
        } finally {
          if (isAlive(self)) self.is_syncing_with_icloud = false;
        }
      }
      if (!isCurrent(self) || self.secret_token()) return;
      if (!key && self.is_appletest()) {
        key = yield MicroBlogApi.get_centralized_key(self.username);
      }
      if (!isCurrent(self) || self.secret_token()) return;
      if (key) {
        Tokens.add_new_secret_token(self.username, key);
      } else {
        const prompt = () => {
          if (isCurrent(self) && !self.secret_token()) {
            App.open_sheet('secret-key-prompt-sheet');
          }
        };
        if (Platform.OS === 'ios') setTimeout(prompt, 500);
        else prompt();
      }
    }),

    fetch_notebooks: flow(function*() {
      console.log("User:fetch_notebooks")
      const data = yield MicroBlogApi.fetch_notebooks()
      if (!isCurrent(self)) return;
      console.log("User:fetch_notebooks:data", data)
      if (data !== API_ERROR && data.items != null) {
        console.log("User:fetch_notebooks:items", data.items.length)
        data.items.forEach((notebook) => {
          const existing_notebook = self.notebooks.find(n => n.id === notebook.id)
          if (existing_notebook) {
            existing_notebook.hydrate()
            if (existing_notebook.title !== notebook.title) {
              existing_notebook.update_title(notebook.title)
            }
            if (notebook._microblog != null) {
              existing_notebook.update_microblog_data(notebook._microblog)
            }
          }
          else {
            self.notebooks.push({ username: self.username, ...notebook })
          }
        })

        // We also need to check if there are notebooks that no longer exist
        const notebooks_to_delete = self.notebooks.filter(notebook =>
          !data.items.some(item => item.id === notebook.id)
        )

        if (notebooks_to_delete.some(notebook => notebook.id === self.selected_notebook?.id)) {
          const new_selected = self.notebooks.find(notebook =>
            !notebooks_to_delete.includes(notebook)
          )
          self.selected_notebook = new_selected || null
        }

        self.notebooks = self.notebooks.filter(notebook =>
          !notebooks_to_delete.includes(notebook)
        )

        self.set_selected_notebook()
      }
    }),

    set_selected_notebook: flow(function*(notebook = null, should_fetch = false) {
      if (self.selected_notebook == null && self.notebooks.length > 0) {
        self.selected_notebook = self.notebooks[0]
      }
      else if (notebook) {
        self.selected_notebook = notebook
      }
      if (should_fetch) {
        notebook.hydrate()
      }
    }),

    trigger_notebook_delete: flow(function*(notebook = null) {
      if (notebook) {
        Alert.alert(
          "Delete notebook?",
          "Are you sure you want to delete this notebook? All your notes in this notebook will be deleted.",
          [
            {
              text: "Cancel",
              style: 'cancel',
            },
            {
              text: "Delete",
              onPress: () => self.delete_notebook(notebook),
              style: 'destructive'
            },
          ],
          { cancelable: false },
        )
      }
    }),

    delete_notebook: flow(function*(notebook = null) {
      console.log("User:delete_notebook", notebook)
      if (notebook) {
        // Before deleting the notebook, let's set a new default one
        if (self.notebooks.length > 1) {
          const notebooks_without_notebook_deleting = self.notebooks.filter(n => n !== notebook)
          if (notebooks_without_notebook_deleting) {
            self.set_selected_notebook(notebooks_without_notebook_deleting[0])
          }
        }
        else {
          self.selected_notebook = null
        }
        // OK, now let's go and delete that notebook
        const data = yield MicroBlogApi.delete_notebook(notebook.id)
        if (!isCurrent(self)) return;
        if (data !== DELETE_ERROR) {
          destroy(notebook)
          self.fetch_notebooks()
        }
        else {
          Alert.alert("Couldn't delete your notebook...", "Please try again.")
        }
      }
    }),

    create_notebook: flow(function*(name) {
      console.log("User:create_notebook", name)
      self.is_saving_new_notebook = true
      const data = yield MicroBlogApi.create_or_rename_notebook(name)
      if (!isCurrent(self)) return;
      if (data != POST_ERROR) {
        const notebook_object = {
          id: data.id,
          title: data.name,
          username: self.username
        }
        const notebook = Notebook.create(notebook_object)
        if (notebook) {
          App.set_is_creating_notebook(false)
          self.notebooks.push(notebook)
          self.set_selected_notebook(notebook, true)
        }
      }
      else {
        Alert.alert("Couldn't create your notebook...", "Please try again.")
      }
      self.is_saving_new_notebook = false
    }),

    reset_notebook_state: flow(function*(notebook) {
      const found_notebook = self.notebooks.find(n => n === notebook)
      if (found_notebook) {
        found_notebook.set_is_renaming_notebook(false)
      }
    }),

    prompt_delete_secret_key: flow(function*() {
      Alert.alert(
        "Delete this key?",
        "Make sure you have downloaded a copy of the key if you need to access these notes again.",
        [
          {
            text: "Cancel",
            style: 'cancel',
          },
          {
            text: "Delete",
            onPress: () => {
              SheetManager.hide("menu-sheet");
              Tokens.destroy_secret_token(self.username);
              self.check_for_exisence_of_secret_token();
            },
            style: 'destructive'
          },
        ],
        { cancelable: false },
      );
    }),

    find_and_select_notebook: flow(function*(notebook_name) {
      console.log("User:find_and_select_notebook", notebook_name)
      const found_notebook = self.notebooks.find(n => n.title.toLowerCase() === notebook_name.toLowerCase())
      if (found_notebook) {
        self.set_selected_notebook(found_notebook)
      }
    }),
    
    fetch_bookmarks: flow(function* () {
      console.log("User:fetch_bookmarks")
      App.set_is_loading_bookmarks(true)
      const bookmarks = yield MicroBlogApi.get_bookmarks()
      if (!isCurrent(self)) return;
      if(bookmarks !== API_ERROR && bookmarks.items){
        self.bookmarks = bookmarks.items
        self.last_bookmark_fetch = new Date
      }
      App.set_is_loading_bookmarks(false)
      console.log("User:fetch_bookmarks:count", self.bookmarks.length)
    }),
    
    fetch_bookmarks_with_selected_tag: flow(function* () {
      console.log("User:fetch_bookmarks_with_selected_tag", self.selected_tag)
      App.set_is_loading_bookmarks(true)
      const bookmarks = yield MicroBlogApi.get_bookmarks(null, self.selected_tag)
      if (!isCurrent(self)) return;
      if(bookmarks !== API_ERROR && bookmarks.items){
        self.bookmarks = bookmarks.items
        self.last_bookmark_fetch = new Date
      }
      App.set_is_loading_bookmarks(false)
      console.log("User:fetch_bookmarks_with_selected_tag:count", self.bookmarks.length)
    }),
    
    destroy_bookmark: flow(function* (bookmark) {
      console.log("User:destroy_bookmark", bookmark)
      destroy(bookmark)
      App.show_toast_message("bookmark_removed")
    }),
    
    fetch_more_bookmarks: flow(function* () {
      console.log("User:fetch_more_bookmarks", self.bookmarks.length > 0)
      
      if(self.bookmarks.length > 0){
        console.log("User:fetch_more_bookmarks:before_id", self.bookmarks[self.bookmarks.length - 1]?.id)
        const bookmarks = yield MicroBlogApi.get_bookmarks(self.bookmarks[self.bookmarks.length - 1].id)
        if (!isCurrent(self)) return;
        console.log("User:fetch_more_bookmarks:count", bookmarks?.items?.length)
        if(bookmarks !== API_ERROR && bookmarks.items){
          bookmarks.items.map(bookmark => {
            const existing_bookmark = self.bookmarks.find(b => b.id === bookmark.id)
            if(existing_bookmark != null) return
            self.bookmarks.push(bookmark)
          })
          self.last_bookmark_fetch = new Date
          console.log("User:fetch_more_bookmarks:total_count", self.bookmarks.length)
        }
      }
      
    }),
    
    fetch_highlights: flow(function* () {
      console.log("User:fetch_highlights")
      App.set_is_loading_highlights(true)
      const highlights = yield MicroBlogApi.get_highlights()
      if (!isCurrent(self)) return;
      if(highlights !== API_ERROR && highlights.items){
        self.highlights = highlights.items
      }
      App.set_is_loading_highlights(false)
      console.log("User:fetch_highlights:count", self.highlights.length)
    }),
    
    destroy_highlight: flow(function* (highlight) {
      console.log("User:destroy_highlight", highlight)
      destroy(highlight)
      App.show_toast_message("highlight_removed")
    }),
    
    fetch_tags: flow(function* () {
      console.log("User:fetch_tags")
      App.set_is_loading_highlights(true)
      const tags = yield MicroBlogApi.get_tags()
      if (!isCurrent(self)) return;
      if (Array.isArray(tags)) {
        self.tags = tags
      }
      const recent_tags = yield MicroBlogApi.get_tags(true, 5)
      if (!isCurrent(self)) return;
      if (Array.isArray(recent_tags)) {
        self.recent_tags = recent_tags
      }
      App.set_is_loading_highlights(false)
      console.log("User:fetch_tags:count", self.tags.length, self.recent_tags.length)
    }),
    
    set_selected_tag: flow(function* (tag = null) {
      console.log("User:set_selected_tag", tag)
      self.selected_tag = tag
      if(tag == null){
        App.set_bookmark_tag_filter_query(null)
        self.fetch_bookmarks()
      }
      else{
        self.fetch_bookmarks_with_selected_tag()
      }
    }),
    
    open_bookmark_tag_sheet: flow(function* (bookmark) {
      self.selected_bookmark = bookmark
      bookmark.set_temp_tags()
      App.open_sheet("add-tags")
    })

  }))
  .views(self => ({

    token() {
      return Tokens.token_for_username(self.username, "user")?.token
    },

    secret_token() {
      return Tokens.secret_token_for_username(self.username, "secret")?.token
    },
    
    can_create_notebook() {
      return self.can_use_notes()
    },

    can_use_notes() {
      return (self.plan != "") && (self.plan !== "free") && (self.plan !== "one")
    },

    is_appletest() {
      return (self.username == "appletest")
    },
    
    filtered_tags(){
      return App.tag_filter_query != null && App.tag_filter_query != "" && self.tags.length > 0 ? self.tags.filter(tag => tag.includes(App.tag_filter_query)) : self.tags
    }

  }))

export default User;
