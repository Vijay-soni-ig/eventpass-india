import { ReactNode } from 'react';
import RoleRoute from '@/components/RoleRoute';

interface PlatformRouteProps {
  children: ReactNode;
}

// Match the server's requirePlatformAdmin check. Support and finance staff enter too; the menu and the API limit what they can reach. The API authorizes
// only the current database-backed platformRole, so a legacy or inconsistent
// roles.platformAdmin flag must not send a user into a platform-only UI.
const PlatformRoute = ({ children }: PlatformRouteProps) => (
  <RoleRoute allow={(user) => user.platformRole !== null && user.platformRole !== undefined} fallback="/dashboard">
    {children}
  </RoleRoute>
);

export default PlatformRoute;
