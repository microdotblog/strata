module.exports = {
  dependencies: {
    // iOS uses VisionCamera's native QR output. ML Kit excludes arm64 simulators.
    'react-native-vision-camera-barcode-scanner': {
      platforms: {ios: null},
    },
  },
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
};
