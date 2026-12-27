import type { Metadata } from 'next';
import { WorkspaceView } from '@/components/WorkspaceView';

export const metadata: Metadata = {
  title: 'Conversation & Case Draft | Navi AI',
};

export default function HomePage() {
  return <WorkspaceView />;
}
