import type { Metadata } from 'next';
import { CaseFileView } from '@/components/CaseFileView';

export const metadata: Metadata = {
  title: 'Your Preparation File | Navi AI',
};

export default function CasePage() {
  return <CaseFileView />;
}
