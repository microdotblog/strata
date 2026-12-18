import * as React from 'react';
import {observer} from 'mobx-react';
import {
  ActivityIndicator,
  Button,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Auth from '../../stores/Auth';
import Login from '../../stores/Login';
import App from '../../stores/App';

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 15,
  },
  form: {
    width: '100%',
    maxWidth: 440,
    alignItems: 'center',
  },
  prompt: {fontWeight: '700', textAlign: 'center'},
  recovery: {marginTop: 8, textAlign: 'center'},
  field: {
    width: '100%',
    height: 50,
    fontSize: 17,
    borderWidth: 1,
    borderRadius: 5,
    marginVertical: 15,
    paddingHorizontal: 15,
  },
  spinner: {marginVertical: 15},
});

@observer
export default class LoginScreen extends React.Component {
  render() {
    const textColor = {color: App.theme_text_color()};
    return (
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[
          styles.screen,
          {backgroundColor: App.theme_background_color()},
        ]}>
        <View style={styles.form}>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.prompt, textColor]}>
            {Auth.expired_username
              ? `Your session for @${Auth.expired_username} has expired. Please sign in again.`
              : 'Enter your email address to sign in to Micro.blog:'}
          </Text>
          {Auth.expired_username && Auth.pending_note && (
            <Text style={[styles.recovery, textColor]}>
              Sign in with the same account to recover your unsaved note.
              Signing out or closing Strata will discard it.
            </Text>
          )}
          <TextInput
            placeholderTextColor="lightgrey"
            textContentType={'emailAddress'}
            placeholder={'Enter your email address'}
            returnKeyType={'go'}
            keyboardType={'email-address'}
            blurOnSubmit={true}
            autoFocus={false}
            autoCorrect={true}
            autoCapitalize="none"
            autoComplete={'email'}
            clearButtonMode={'while-editing'}
            enablesReturnKeyAutomatically={true}
            underlineColorAndroid={'transparent'}
            style={[
              styles.field,
              {
                backgroundColor: App.theme_input_contrast_background_color(),
                borderColor: Login.show_error
                  ? '#ea053b'
                  : App.theme_accent_color(),
              },
              textColor,
            ]}
            onChangeText={text => Login.set_input_value(text)}
            onSubmitEditing={() => {
              Login.trigger_login();
              Keyboard.dismiss();
            }}
            value={Login.input_value}
          />
          <Button
            title="Continue"
            color={App.theme_accent_color()}
            onPress={() => {
              Login.trigger_login();
              Keyboard.dismiss();
            }}
            disabled={!Login.can_submit()}
          />
          {Login.is_loading && (
            <ActivityIndicator
              animating={Login.is_loading}
              style={styles.spinner}
            />
          )}

          {Auth.expired_username && (
            <Button
              title="Sign Out"
              color={App.theme_accent_color()}
              onPress={() => Auth.logout_user()}
            />
          )}
          {/* <Text style={{fontWeight: "300", color: App.theme_text_color(), lineHeight: 22, textAlign: "center", marginBottom: 5, marginTop: Login.is_loading ? 0 : 8}}>
          By using the app you accept our <TouchableOpacity onPress={() => App.open_url(App.terms_url)}><Text style={{fontWeight: "600", color: App.theme_text_color(), textDecorationLine: "underline"}}>terms of service</Text></TouchableOpacity>, <TouchableOpacity onPress={() => App.open_url(App.privacy_url)}><Text style={{fontWeight: "600", color: App.theme_text_color(), textDecorationLine: "underline"}}>privacy policy</Text></TouchableOpacity>, and <TouchableOpacity onPress={() => App.open_url(App.guidelines_url)}><Text style={{fontWeight: "600", color: App.theme_text_color(), textDecorationLine: "underline"}}>community guidelines</Text></TouchableOpacity>.
        </Text> */}
        </View>
      </KeyboardAvoidingView>
    );
  }
}
