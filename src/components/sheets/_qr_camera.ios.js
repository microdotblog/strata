import {
  Camera,
  isScannedCode,
  useObjectOutput,
} from 'react-native-vision-camera';

const qrTypes = ['qr'];

export default function QRCamera({device, style, onCodeScanned}) {
  const output = useObjectOutput({
    types: qrTypes,
    onObjectsScanned(objects) {
      const code = objects.find(item => isScannedCode(item) && item.value);
      if (code) {
        onCodeScanned([{rawValue: code.value}]);
      }
    },
  });

  return (
    <Camera device={device} isActive={true} style={style} outputs={[output]} />
  );
}
