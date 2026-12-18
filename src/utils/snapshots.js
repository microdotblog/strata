import {Alert} from 'react-native';
import SFInfo from 'react-native-sensitive-info';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Keep writes in order. A slow write from before sign-out must not restore
// credentials or cached notes after their removal.
let pending = Promise.resolve();
let authTimer;

function enqueue(write) {
  pending = pending.then(write).catch(() => {
    Alert.alert(
      'Unable to save account changes',
      'Strata could not update the account data on this device. Please try again.',
    );
  });
  return pending;
}

function writeAuth(snapshot) {
  if (!snapshot.users.length && !snapshot.expired_username) {
    return AsyncStorage.removeItem('Auth');
  }
  return AsyncStorage.setItem('Auth', JSON.stringify(snapshot));
}

export function scheduleAuth(snapshot) {
  clearTimeout(authTimer);
  authTimer = setTimeout(() => enqueue(() => writeAuth(snapshot)), 1500);
}

export function saveTokens({tokens}) {
  return enqueue(() =>
    tokens.length
      ? SFInfo.setItem('Tokens', JSON.stringify({tokens}), {})
      : SFInfo.deleteItem('Tokens', {}),
  );
}

export function flushAuth(snapshot) {
  clearTimeout(authTimer);
  return enqueue(() => writeAuth(snapshot));
}
