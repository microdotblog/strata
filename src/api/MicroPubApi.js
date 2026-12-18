import {Alert} from 'react-native';
import {authenticatedRequest, SessionError, MICRO_BLOG} from './session';

export const FETCH_ERROR = 2;
export const POST_ERROR = 3;
export const FETCH_OK = 4;
export const POST_OK = 5;
export const NO_AUTH = 6;
export const DELETE_ERROR = 7;

class MicroPubApi {
  async query(service, params) {
    try {
      return await authenticatedRequest(`${service.endpoint}?${params}`, {
        token: service.token ?? null,
      });
    } catch (error) {
      return FETCH_ERROR;
    }
  }

  get_config(service) {
    return this.query(service, 'q=config');
  }

  async post(service, body, form = true) {
    try {
      await authenticatedRequest(service.endpoint, {
        method: 'POST',
        token: service.token ?? null,
        body,
        form,
        expectJson: false,
      });
      return true;
    } catch (error) {
      if (!(error instanceof SessionError)) {
        Alert.alert(
          'Something went wrong.',
          error.message || 'Please try again later.',
        );
      }
      return POST_ERROR;
    }
  }

  async send_post(
    service,
    content,
    title = null,
    categories = [],
    status = null,
    syndicate_to = null,
  ) {
    const params = new FormData();
    params.append('h', 'entry');
    params.append('content', content);
    if (title) {
      params.append('name', title);
    }
    if (status) {
      params.append('post-status', status);
    }
    if (categories.length) {
      categories.forEach(category => {
        params.append('category[]', category);
      });
    }
    params.append('mp-destination', service.destination);
    if (syndicate_to != null && syndicate_to.length > 0) {
      syndicate_to.forEach(syndicate => {
        params.append('mp-syndicate-to[]', syndicate);
      });
    } else if (syndicate_to != null && syndicate_to.length === 0) {
      params.append('mp-syndicate-to[]', '');
    }

    return this.post(service, params);
  }

  get_categories(service, destination = null) {
    return this.query(
      service,
      new URLSearchParams({
        q: 'category',
        'mp-destination': destination,
      }),
    );
  }

  get_syndicate_to(service, destination = null) {
    return this.query(
      service,
      new URLSearchParams({
        q: 'syndicate-to',
        'mp-destination': destination,
      }),
    );
  }

  async send_entry(service, entry, entry_type) {
    const params = new FormData();
    params.append('h', 'entry');
    params.append(entry_type, entry);
    params.append('mp-destination', service.destination);

    return this.post(service, params);
  }

  async post_update(service, content, url, title, categories) {
    const params = {
      action: 'update',
      url: url,
      'mp-destination': service.destination,
      replace: {
        content: [content],
        name: [title],
        category: categories,
      },
    };

    return this.post(
      {...service, endpoint: `${MICRO_BLOG}/micropub`},
      JSON.stringify(params),
      false,
    );
  }
}

export default new MicroPubApi();
