import { isAlive, types, flow } from 'mobx-state-tree'
import Tokens from './../../Tokens'
import MicroPubApi, { DELETE_ERROR, FETCH_ERROR } from './../../../api/MicroPubApi'
import Config from './Config'
import { Alert } from 'react-native'
import App from '../../App'

const Service = types.model('Service', {
  id: types.identifier,
  name: types.maybeNull(types.string),
  url: types.maybeNull(types.string),
  type: types.maybeNull(types.string),
  username: types.maybeNull(types.string),
  is_microblog: types.optional(types.boolean, false),
  config: types.maybeNull(Config),
  is_loading_posts: types.optional(types.boolean, false),
  blog_id: types.maybeNull(types.string),
})
.actions(self => ({

  hydrate: flow(function* () {
    console.log("Service:hydrate", self.id)
    if(self.credentials()?.token == null){ return }
    if(self.is_microblog || self.type === "micropub"){
      const config = yield MicroPubApi.get_config(self.service_object())
      if (!isAlive(self)) return;
      console.log("Service:hydrate:micropub:config", config)
      if (config && config !== FETCH_ERROR) {
        // We need to check if config.destination exists, and if not, we need to create it.
        if(config.destination == null){
          config.destination = [
            {
              uid: self.name.includes("http://") || self.name.includes("https://") ? self.name : `https://${self.name}`,
              name: self.name
            }
          ]
        }
        // Before we set the new config, let's check if we had a config beforehand
        const previously_set_destination = self.config?.selected_posts_destination
        self.config = config        
        if(previously_set_destination != null){
          self.config.set_previously_selected_posts_destination(previously_set_destination)
        }
        else{
          self.config.hydrate_default_destination()
        }
        self.check_for_syndicate_to_targets()
        if(App.is_share_extension){
          self.check_for_categories()
        }
      }
    }
  }),
  
  afterCreate: flow(function* () {
    self.hydrate()
  }),

  check_for_categories: flow(function* () {
    
    if(self.credentials()?.token == null){ return }
    
    if(self.config?.destination != null && self.config.destination.length > 0 && self.type !== "xmlrpc"){
      self.config.destination.forEach(async (destination) => {
        // TODO: Perhaps check if we already have categories downloaded before fetching,
        // as we download them on demand when opening the new post screen.
        console.log("Endpoint:check_for_categories", destination.uid)
        const data = await MicroPubApi.get_categories(self.service_object(), destination.uid)
        if (!isAlive(self)) return;
        console.log("Endpoint:check_for_categories:categories", data)
        if (isAlive(destination) && data?.categories != null) {
          destination.set_categories(data.categories)
        }
      })
    }
    else if(self.type === "xmlrpc"){
      self.get_xml_rpc_categories()
    }
  }),
  
  check_for_posts: flow(function* () { 
    if(self.config?.destination != null && self.config.destination.length > 0){
      self.config.destination.forEach((destination) => {
        self.check_for_posts_for_destination(destination)
      })
    }
  }),
  
  check_for_posts_for_destination: flow(function* (destination) { 
    if(destination){
      self.is_loading_posts = true
      console.log("Endpoint:check_for_posts_for_destination", destination.uid)
      const data = yield MicroPubApi.get_posts(self.service_object(), destination.uid)
      if (!isAlive(self)) return;
      console.log("Endpoint:check_for_posts_for_destination:posts", data?.items?.length)
      if(data?.items != null){
        destination.set_posts(data.items)
      }
      self.is_loading_posts = false
    }
  }),
  
  update_posts_for_active_destination: flow(function* () {
    const active_destination = self.config.posts_destination()
    if(active_destination){
      self.check_for_posts_for_destination(active_destination)
    }
  }),
  
  set_active_destination: flow(function* (destination, type = null) { 
    if(destination){
      if(type === "posts"){
        self.config.set_selected_posts_destination(destination)// TODO: Probably rewrite this too so it's more generic.
        self.check_for_posts_for_destination(destination)
      }
      else if(type === "pages"){
        self.config.set_selected_posts_destination(destination)
        self.check_for_pages_for_destination(destination)
      }
      else if(type === "uploads"){
        self.config.set_selected_posts_destination(destination)
        self.check_for_uploads_for_destination(destination)
      }
    }
  }),
  
  trigger_post_delete(post) {
    console.log("Destination:trigger_post_delete", post)
    Alert.alert(
      "Delete post?",
      "Are you sure you want to delete this post?",
      [
        {
          text: "Cancel",
          style: 'cancel',
        },
        {
          text: "Delete",
          onPress: () => self.delete_post(post),
          style: 'destructive'
        },
      ],
      {cancelable: false},
    )
  },
    
  delete_post: flow(function* (post) {
    console.log("Destination:delete_post", post)
    const status = yield MicroPubApi.delete_post(self.service_object(), post.url)
    if (!isAlive(self)) return;
    if(status !== DELETE_ERROR){
      App.show_toast("Post was deleted.")
      self.update_posts_for_active_destination()
    }
    else{
      Alert.alert("Error Deleting Post", "Could not delete post. Please try again.")
    }
  }),

  delete_page: flow(function* (page) {
    console.log("Destination:delete_page", page)
    const status = yield MicroPubApi.delete_post(self.service_object(), page.url)
    if (!isAlive(self)) return;
    if(status !== DELETE_ERROR){
      App.show_toast("Page was deleted.")
      self.update_pages_for_active_destination()
    }
    else{
      Alert.alert("Error Deleting Post", "Could not delete post. Please try again.")
    }
  }),

  publish_draft: flow(function* (post) {
    console.log("Destination:publish_draft", post)
    const status = yield MicroPubApi.publish_draft(self.service_object(), post.content, post.url, post.name)
    if (!isAlive(self)) return;
    if(status !== DELETE_ERROR){
      App.show_toast("Post was published.")
      self.update_posts_for_active_destination()
    }
    else{
      Alert.alert("Error Publishing", "Could not publish the draft. Please try again.")
    }
  }),

  check_for_syndicate_to_targets: flow(function* () { 
    if(self.config?.destination != null && self.config.destination.length > 0 && (self.is_microblog || self.type === "micropub")){
      self.config.destination.forEach(async (dest) => {
        console.log("Service:check_for_syndicate_to_targets")
        const config = await MicroPubApi.get_syndicate_to(self.service_object(), dest.uid)
        if (!isAlive(self)) return;
        console.log("Service:check_for_syndicate_to_targets:config", config)
        if (isAlive(dest) && config !== FETCH_ERROR && config["syndicate-to"]?.length > 0) {
          console.log("check_for_syndicate_to_targets", config["syndicate-to"])
          dest.set_syndicate_to_targets(config["syndicate-to"])
        }
      })
    }
  }),
  
}))
.views(self => ({
  
  credentials() {
    return self.name != null && self.name === "Micro.blog" && self.username != null && self.is_microblog ? Tokens.token_for_username(self.username) : Tokens.token_for_service_id(self.id)
  },
  
  service_object(){
    return {
      endpoint: self.url,
      username: self.username,
      token: this.credentials()?.token,
      destination: self.config?.active_destination()?.uid,
      media_endpoint: self.config?.media_endpoint(),
      temporary_destination: self.config?.temporary_destination()?.uid,
      blog_id: self.blog_id,
      type: self.type,
    }
  },

  description() {
    return self.name === "Micro.blog" ? "Micro.blog hosted blog" : "WordPress or compatible blog"
  },
  
  active_destination(){
    return self.config?.active_destination()
  }
  
}))

export default Service;
