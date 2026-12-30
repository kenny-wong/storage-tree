import test from 'node:test';
import assert from 'node:assert/strict';
import { devicesSignature, phoneChanged, pickDevice, samePhone } from '../public/device-watch.js';
import { devices } from '../api/sources.js';

const usb = { serial: 'ABC', state: 'device', model: 'Fold', transports: ['usb'], serials: ['ABC'] };
const other = { serial: 'XYZ', state: 'device', model: 'Pixel', transports: ['usb'], serials: ['XYZ'] };

test('a phone plugged in, allowed or unplugged changes what the list says', () => {
  const none = devicesSignature({ adb: 'adb', devices: [] });
  const waiting = devicesSignature({ adb: 'adb', devices: [{ ...usb, state: 'unauthorized' }] });
  const ready = devicesSignature({ adb: 'adb', devices: [usb] });
  assert.notEqual(none, waiting);
  assert.notEqual(waiting, ready);
  assert.equal(ready, devicesSignature({ adb: 'adb', devices: [{ ...usb }] }));
});

test('the phone shown stays chosen when another one is plugged in', () => {
  assert.equal(pickDevice([other, usb], usb), usb);
  assert.equal(phoneChanged(usb, pickDevice([other, usb], usb)), false);
});

test('a phone that moves from USB to Wi-Fi is still the one chosen', () => {
  const both = { ...usb, serials: ['ABC', '10.0.0.2:5555'] };
  const wifi = { ...usb, serial: '10.0.0.2:5555', serials: ['10.0.0.2:5555'], transports: ['wifi'] };
  assert.equal(pickDevice([other, wifi], both), wifi);
});

test('a result belongs to the phone with its serial number, over whichever connection', () => {
  const overWifi = { id: 'ABC', serial: '10.0.0.2:5555', serials: ['10.0.0.2:5555'] };
  assert.equal(samePhone({ phone: 'ABC' }, overWifi), true);
  assert.equal(samePhone({ phone: '10.0.0.2:5555' }, overWifi), true); // saved by 1.27.0
  assert.equal(samePhone({ phone: 'XYZ' }, overWifi), false);
  assert.equal(samePhone({ phone: 'ABC' }, null), false);
});

test('a ready phone is chosen over one still waiting, and none gives null', () => {
  const waiting = { ...usb, state: 'unauthorized' };
  assert.equal(pickDevice([waiting, other], waiting), other);
  assert.equal(pickDevice([waiting], null), waiting);
  assert.equal(pickDevice([], usb), null);
});

test('the serial number is read once while a phone stays connected, again after it left', async () => {
  let listed = 'ABC device model:Fold\n';
  let asked = 0;
  const run = async (_adb, args) => {
    if (args[0] === 'devices') return { code: 0, stdout: `List of devices attached\n${listed}`, stderr: '' };
    asked++;
    return { code: 0, stdout: 'HW1\n', stderr: '' };
  };
  const look = () => devices({}, run, () => 'adb');
  await look();
  await look();
  assert.equal(asked, 1);
  listed = '';
  await look();
  listed = 'ABC device model:Fold\n';
  await look();
  assert.equal(asked, 2);
});
