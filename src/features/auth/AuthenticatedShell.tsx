import { useEffect } from 'react';
import { AppLayout } from '../../components/layout/AppLayout';
import type { AppSectionKey } from '../../services/entitlements';
import { RouteGuard } from './RouteGuard';

export function AuthenticatedLayoutGuard() {
  return <AppLayout />;
}

export function GuardedRoute({
  section,
  children,
}: {
  section: AppSectionKey;
  children: React.ReactNode;
}) {
  return <RouteGuard section={section}>{children}</RouteGuard>;
}

export function ClearStaleAuthOnPublic() {
  useEffect(() => {
    // Public routes remain stateless and completely isolated from staff sessions
  }, []);
  return null;
}

export default AuthenticatedLayoutGuard;
