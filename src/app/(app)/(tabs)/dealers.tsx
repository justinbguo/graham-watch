import { Redirect } from 'expo-router';

export { TabErrorBoundary as ErrorBoundary } from '@/components/ErrorState';

export default function DealersTab() {
  return <Redirect href="/" />;
}
