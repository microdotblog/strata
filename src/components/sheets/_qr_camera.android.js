import {CodeScanner} from 'react-native-vision-camera-barcode-scanner';

export default function QRCamera({style, onCodeScanned}) {
  return (
    <CodeScanner
      isActive={true}
      style={style}
      barcodeFormats={['qr-code']}
      onBarcodeScanned={onCodeScanned}
    />
  );
}
