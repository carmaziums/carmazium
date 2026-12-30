import { DeletionNotice } from '../../../components/DeletionNotice';
import React from 'react';
import { Alert, View, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SettingsScreen } from '../SettingsScreen';
import { apiClient } from '../../../lib/apiClient';

const mockLogout = jest.fn();
const mockNavigate = jest.fn();
let mockAuth: any;
let mockRoute: any;
let mockProfile: any;

jest.mock('../../../store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: any) => selector ? selector(mockAuth) : mockAuth,
    { getState: () => mockAuth },
  ),
}));
jest.mock('../../../store/guidedTourStore', () => ({
  useGuidedTourStore: { getState: () => ({ replay: jest.fn() }) },
}));
jest.mock('../../../lib/apiClient', () => ({ apiClient: jest.fn() }));
jest.mock('../../../lib/storageHelper', () => ({
  convertAndCompress: jest.fn(), uploadToStorage: jest.fn(),
}));
jest.mock('../../../lib/addressVerificationApi', () => ({
  startAddressVerification: jest.fn(), confirmAddressVerification: jest.fn(),
}));
jest.mock('../../../lib/chatApi', () => ({ getOrCreateSupportRoom: jest.fn() }));
jest.mock('../../../lib/themePreference', () => ({
  getThemePreference: () => 'light', promptThemeChange: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => mockRoute,
  useFocusEffect: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-image', () => ({ Image: require('react-native').View }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: require('react-native').View }));
jest.mock('@/components/BrandIcon', () => ({ Ionicons: () => null }));
jest.mock('../../../components/WebsiteTopBar', () => ({ WebsiteTopBar: () => null }));
jest.mock('../../../components/AndroidUpdateSettings', () => ({ AndroidUpdateSettings: () => null }));
jest.mock('../../../components/IconButton', () => ({ IconButton: () => null }));
jest.mock('../../../components/ProfileImagePresentation', () => ({
  PresentedProfileImage: () => null, ProfileImageAdjustment: () => null,
}));
jest.mock('../../../components/BottomSheet', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    BottomSheet: ({ visible, title, children }: any) => visible
      ? React.createElement(View, null, React.createElement(Text, null, title), children)
      : null,
  };
});

const request = apiClient as jest.Mock;
const deleteRequests = () => request.mock.calls.filter(([, options]) => options?.method === 'DELETE');
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockLogout.mockResolvedValue(undefined);
  mockRoute = { params: undefined };
  mockProfile = { isProtectedAdmin: false };
  mockAuth = {
    user: { id: 'synthetic-user', email: 'test@example.com', firstName: 'Synthetic', lastName: 'User' },
    accountRole: 'buyer', updateUser: jest.fn(), initializeAuth: jest.fn(),
    logout: mockLogout, setRole: jest.fn(),
  };
  request.mockImplementation((path, options) => Promise.resolve(options?.method === 'DELETE'
    ? { success: true }
    : path.startsWith('/profiles/')
      ? { success: true, data: { badges: [], rating: { average: 0, count: 0 } } }
      : { success: true, data: { ...mockAuth.user, role: mockAuth.accountRole.toUpperCase(), ...mockProfile, notifyOnSale: true, showPublicProfile: true } }));
});

afterEach(() => jest.restoreAllMocks());

async function openDeletion() {
  const ui = render(<View><SettingsScreen /><DeletionNotice /></View>);
  await act(async () => {});
  fireEvent.press(ui.getByRole('button', { name: 'Delete account' }));
  return ui;
}

test.each(['buyer', 'dealer', 'contractor', 'admin'])('%s can find deletion from default Settings without opening Security', async role => {
  mockAuth.accountRole = role;
  const ui = await openDeletion();
  expect(ui.getByText('Delete your account?')).toBeTruthy();
  expect(ui.getByText(/Some transaction, payment and dispute records are retained/)).toBeTruthy();
  expect(deleteRequests()).toHaveLength(0);
});

test.each([true, undefined])('protected or older-backend administrator %p has no deletion controls and keeps public-profile access', async protectedFlag => {
  mockAuth.accountRole = 'admin';
  mockProfile = { isProtectedAdmin: protectedFlag };
  mockRoute = { params: { section: 'security' } };
  const ui = render(<SettingsScreen />);
  await act(async () => {});
  expect(ui.queryByRole('button', { name: 'Delete account' })).toBeNull();
  expect(ui.getByRole('button', { name: 'View Public Profile' })).toBeTruthy();
  expect(ui.getByText(protectedFlag === true ? 'PROTECTED OWNER ADMINISTRATOR' : 'ADMINISTRATOR ACCOUNT')).toBeTruthy();
  expect(deleteRequests()).toHaveLength(0);
  expect(mockLogout).not.toHaveBeenCalled();
});

test('profile loading cannot expose deletion before the server protection status is known', async () => {
  const pendingProfile = deferred<any>();
  request.mockImplementation(path => path === '/users/me' ? pendingProfile.promise : Promise.resolve({ success: true, data: {} }));
  const ui = render(<SettingsScreen />);
  expect(ui.queryByRole('button', { name: 'Delete account' })).toBeNull();
  await act(async () => pendingProfile.resolve({ success: true, data: { ...mockAuth.user, role: 'ADMIN', isProtectedAdmin: true } }));
  expect(ui.queryByRole('button', { name: 'Delete account' })).toBeNull();
  expect(deleteRequests()).toHaveLength(0);
});

test('opening, mistyping or cancelling deletion never sends a destructive request', async () => {
  const ui = await openDeletion();
  fireEvent.press(ui.getByRole('button', { name: 'Permanently delete my account' }));
  fireEvent.changeText(ui.getByLabelText('Account deletion confirmation'), 'DELET');
  fireEvent.press(ui.getByRole('button', { name: 'Permanently delete my account' }));
  fireEvent.press(ui.getByText('Cancel'));
  expect(deleteRequests()).toHaveLength(0);
  expect(ui.queryByText('Account deleted')).toBeNull();
  expect(mockLogout).not.toHaveBeenCalled();
  expect(ui.queryByText('Delete your account?')).toBeNull();
});

test('confirmed deletion sends one request, and keeps the receipt through Settings unmount and logout', async () => {
  const pendingDelete = deferred<{ success: boolean }>();
  const pendingLogout = deferred<void>();
  const ui = await openDeletion();
  request.mockReturnValueOnce(pendingDelete.promise);
  mockLogout.mockReturnValueOnce(pendingLogout.promise);
  fireEvent.changeText(ui.getByLabelText('Account deletion confirmation'), ' delete ');
  const button = ui.getByRole('button', { name: 'Permanently delete my account' });
  act(() => { fireEvent.press(button); fireEvent.press(button); });
  expect(deleteRequests()).toEqual([['/users/me', {
    method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }),
  }]]);
  expect(ui.queryByText('Account deleted')).toBeNull();
  expect(mockLogout).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();

  await act(async () => pendingDelete.resolve({ success: true }));
  expect(mockLogout).toHaveBeenCalledTimes(1);
  expect(Alert.alert).not.toHaveBeenCalled();
  ui.rerender(<View><Text>Sign in to continue</Text><DeletionNotice /></View>);
  expect(ui.getByText('Account deleted')).toBeTruthy();
  expect(ui.getByText(/Signing out/)).toBeTruthy();
  expect(ui.queryByText('OK')).toBeNull();
  await act(async () => pendingLogout.resolve(undefined));
  expect(ui.getByText(/You are now signed out/)).toBeTruthy();
  expect(ui.getByText(/If you used Sign in with Apple/)).toBeTruthy();
  fireEvent.press(ui.getByRole('button', { name: 'OK' }));
  await waitFor(() => expect(ui.queryByText('Account deleted')).toBeNull());
  expect(ui.getByText('Sign in to continue')).toBeTruthy();
  expect(ui.queryByText('Delete your account?')).toBeNull();
});

test('server refusal remains visible and allows a deliberate retry without claiming success', async () => {
  const ui = await openDeletion();
  fireEvent.changeText(ui.getByLabelText('Account deletion confirmation'), 'DELETE');
  request.mockRejectedValueOnce(new Error('You have a live auction in progress. Please wait for it to end before deleting your account.'));
  fireEvent.press(ui.getByRole('button', { name: 'Permanently delete my account' }));
  await ui.findByText(/You have a live auction in progress/);
  expect(ui.queryByText('Account deleted')).toBeNull();
  expect(mockLogout).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();

  request.mockResolvedValueOnce({ success: true });
  fireEvent.press(ui.getByRole('button', { name: 'Permanently delete my account' }));
  await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1));
  expect(deleteRequests()).toHaveLength(2);
  fireEvent.press(await ui.findByRole('button', { name: 'OK' }));
  await waitFor(() => expect(ui.queryByText('Account deleted')).toBeNull());
});

test.each([undefined, {}, { success: false }])('an unconfirmed server response %p cannot sign out or claim deletion', async response => {
  const ui = await openDeletion();
  fireEvent.changeText(ui.getByLabelText('Account deletion confirmation'), 'DELETE');
  request.mockResolvedValueOnce(response);
  fireEvent.press(ui.getByRole('button', { name: 'Permanently delete my account' }));
  await ui.findByText('Account deletion was not confirmed. Please try again.');
  expect(ui.queryByText('Account deleted')).toBeNull();
  expect(mockLogout).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('a local sign-out failure does not falsely report that the completed account deletion failed', async () => {
  const ui = await openDeletion();
  fireEvent.changeText(ui.getByLabelText('Account deletion confirmation'), 'DELETE');
  mockLogout.mockRejectedValueOnce(new Error('synthetic cleanup failure'));
  fireEvent.press(ui.getByRole('button', { name: 'Permanently delete my account' }));
  await ui.findByText(/Close and reopen CarMazium/);
  expect(ui.getByText('Account deleted')).toBeTruthy();
  fireEvent.press(ui.getByRole('button', { name: 'OK' }));
  await waitFor(() => expect(ui.queryByText('Account deleted')).toBeNull());
  expect(deleteRequests()).toHaveLength(1);
  expect(ui.queryByText('Delete your account?')).toBeNull();
});
