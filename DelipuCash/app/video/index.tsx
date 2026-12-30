import { View } from 'react-native';
import { Redirect } from 'expo-router';
import { useAuth } from '@/utils/auth/useAuth';
import { useTheme } from '@/utils/theme';

export default function VideoIndexRoute() {
  const { colors } = useTheme();
  const { isReady, isAuthenticated } = useAuth();
  if (!isReady) {
    return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  }
  return <Redirect href={isAuthenticated ? '/(tabs)/videos-new' : '/(auth)/login'} />;
}
