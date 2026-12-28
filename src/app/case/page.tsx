import type { Metadata } from 'next';
import { CaseFileView } from '@/components/CaseFileView';

export const metadata: Metadata = {
  title: 'Your Case File',
};

export default function CasePage() {
  return <CaseFileView />;
}
