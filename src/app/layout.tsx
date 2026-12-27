import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/noto-sans-devanagari';
import './globals.css';
import { NaviSessionProvider } from '@/components/NaviContext';
import { Header } from '@/components/Header';
import { GlobalDialogs } from '@/components/Dialogs';

export const metadata: Metadata = {
  title: 'Navi AI — Citizen Service Preparation Assistant',
  description:
    'Bilingual Hindi and Hinglish voice assistant for source-linked citizen service document preparation.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="hi">
      <body>
        <NaviSessionProvider>
          <Header />
          {children}
          <GlobalDialogs />
        </NaviSessionProvider>
      </body>
    </html>
  );
}
