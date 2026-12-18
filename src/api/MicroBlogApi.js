import Auth from '../stores/Auth';
import {authenticatedRequest, isInvalidToken, MICRO_BLOG} from './session';

export const APP_NAME = 'Strata';
export const REDIRECT_URL = 'strata://signin/';
export const BASE_ENDPOINT = MICRO_BLOG;
export const BASE_ACCOUNT_ENDPOINT = `${BASE_ENDPOINT}/account`;
export const LOGIN_INCORRECT = 1;
export const LOGIN_ERROR = 2;
export const LOGIN_SUCCESS = 3;
export const LOGIN_TOKEN_INVALID = 4;
export const API_ERROR = 5;
export const POST_ERROR = 6;
export const DELETE_ERROR = 7;

class MicroBlogApi {
  async login_with_token(token) {
    console.log('MicroBlogApi:login_with_token');
    try {
      const response = await fetch(
        `${BASE_ACCOUNT_ENDPOINT}/verify?token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
        },
      );
      const data = response.status === 401 ? null : await response.json();
      if (isInvalidToken(response.status, data)) {
        return LOGIN_TOKEN_INVALID;
      }
      return response.ok === false || !data?.username || !data?.token
        ? LOGIN_ERROR
        : data;
    } catch (error) {
      return LOGIN_ERROR;
    }
  }

  async login_with_email(email) {
    const queryParams = new URLSearchParams({
      email: email,
      redirect_url: REDIRECT_URL,
      app_name: APP_NAME,
    }).toString();

    const url = `${BASE_ACCOUNT_ENDPOINT}/signin?${queryParams}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      const data = await response.json();

      if (data.error) {
        return LOGIN_INCORRECT;
      } else {
        return LOGIN_SUCCESS;
      }
    } catch (error) {
      console.log(error);
      return LOGIN_ERROR;
    }
  }

  async request(path, options, failure = API_ERROR) {
    try {
      return await authenticatedRequest(`${BASE_ENDPOINT}${path}`, options);
    } catch (error) {
      return failure;
    }
  }

  fetch_notebooks() {
    return this.request('/notes/notebooks');
  }

  fetch_notes(notebook_id, token) {
    return this.request(`/notes/notebooks/${notebook_id}`, {token});
  }

  fetch_notes_paginated(notebook_id, count = 100, offset = 0, token) {
    return this.request(
      `/notes/notebooks/${notebook_id}?count=${count}&offset=${offset}`,
      {token},
    );
  }

  async fetch_all_notes_for_notebook(
    notebook_id,
    count = 100,
    user_token = Auth.selected_user?.token(),
  ) {
    console.log('MicroBlogApi:fetch_all_notes_for_notebook', notebook_id);
    let offset = 0;
    let has_more = true;
    const items = [];

    while (has_more) {
      const data = await this.fetch_notes_paginated(
        notebook_id,
        count,
        offset,
        user_token,
      );
      if (data === API_ERROR || !Array.isArray(data?.items)) {
        return API_ERROR;
      }

      items.push(...data.items);
      if (data.items.length < count) {
        has_more = false;
      } else {
        offset += count;
      }
    }

    return {items};
  }

  async post_note(
    text = null,
    user_token,
    notebook_id = null,
    id = null,
    is_encrypted = true,
    is_sharing = null,
    is_unsharing = null,
  ) {
    console.log('MicroBlogApi:post_note');

    let form = new FormData();
    if (text !== null) form.append('text', text);
    if (notebook_id !== null) form.append('notebook_id', notebook_id);
    if (id !== null) form.append('id', id);
    if (is_sharing !== null) form.append('is_sharing', is_sharing);
    if (is_unsharing !== null) form.append('is_unsharing', is_unsharing);
    form.append('is_encrypted', is_encrypted);

    return this.request(
      '/notes',
      {method: 'POST', token: user_token, body: form, form: true},
      POST_ERROR,
    );
  }

  async delete_notebook(notebook_id) {
    const result = await this.request(
      `/notes/notebooks/${notebook_id}`,
      {method: 'DELETE'},
      DELETE_ERROR,
    );
    return result === DELETE_ERROR ? DELETE_ERROR : true;
  }

  create_or_rename_notebook(name, id = null) {
    let path = `/notes/notebooks?name=${encodeURIComponent(name)}`;
    if (id !== null) {
      path += `&id=${encodeURIComponent(id)}`;
    }
    return this.request(path, {method: 'POST'}, POST_ERROR);
  }

  async delete_note(note_id) {
    const result = await this.request(
      `/notes/${note_id}`,
      {method: 'DELETE'},
      DELETE_ERROR,
    );
    return result === DELETE_ERROR ? DELETE_ERROR : true;
  }

  async get_centralized_key(username) {
    const data = await this.request(
      `/account/notes/centralkey?username=${encodeURIComponent(username)}`,
    );
    return data?.key || null;
  }

  get_bookmarks(before_id = null, tag = null) {
    let path = '/posts/bookmarks';
    if (before_id && tag == null) {
      path += `?before_id=${before_id}`;
    } else if (tag) {
      path += `?tag=${encodeURIComponent(tag)}`;
    }
    return this.request(path);
  }

  async delete_bookmark(id) {
    const result = await this.request(
      `/posts/bookmarks/${id}`,
      {method: 'DELETE'},
      DELETE_ERROR,
    );
    return result === DELETE_ERROR ? DELETE_ERROR : true;
  }

  get_bookmark_tags(recent = false, count = 10) {
    return this.get_tags(recent, count);
  }

  get_highlights() {
    return this.request('/posts/bookmarks/highlights');
  }

  delete_highlight(id) {
    return this.request(
      `/posts/bookmarks/highlights/${id}`,
      {method: 'DELETE'},
      DELETE_ERROR,
    );
  }

  get_tags(recent = null, count = 10) {
    const params = recent ? `?recent=1&count=${count}` : '';
    return this.request(`/posts/bookmarks/tags${params}`);
  }

  save_tags_for_bookmark(id, tags) {
    return this.request(
      `/posts/bookmarks/${id}?tags=${encodeURIComponent(tags)}`,
      {method: 'POST'},
    );
  }
}

export default new MicroBlogApi();
