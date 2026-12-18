/* eslint-env jest */

import {act, create} from 'react-test-renderer';
import {useObjectOutput} from 'react-native-vision-camera';
import QRCamera from '../src/components/sheets/_qr_camera.ios';

jest.mock('react-native-vision-camera', () => ({
  Camera: 'Camera',
  isScannedCode: object => 'value' in object,
  useObjectOutput: jest.fn(),
}));

it('forwards a decoded iOS QR code in the format the secret key sheet expects', () => {
  const onCodeScanned = jest.fn();
  let camera;
  act(() => {
    camera = create(<QRCamera device={{}} onCodeScanned={onCodeScanned} />);
  });
  const {types, onObjectsScanned} = useObjectOutput.mock.calls[0][0];
  expect(types).toEqual(['qr']);
  onObjectsScanned([]);
  onObjectsScanned([{}, {value: undefined}]);
  expect(onCodeScanned).not.toHaveBeenCalled();

  const value = 'strata://qrcode/example';
  onObjectsScanned([{value}]);
  expect(onCodeScanned).toHaveBeenCalledWith([{rawValue: value}]);
  act(() => camera.unmount());
});
