import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/noto-sans-devanagari';
import './globals.css';
import { NaviSessionProvider } from '@/components/NaviContext';
import { Header } from '@/components/Header';
import { GlobalDialogs } from '@/components/Dialogs';

export const metadata: Metadata = {
  title: {
    default: 'Navi AI — Voice Citizen Service Guide',
    template: '%s — Navi AI',
  },
  applicationName: 'Navi AI',
  description:
    'Bilingual Hindi, Hinglish, and English voice assistant for source-linked citizen service document preparation.',
  icons: {
    icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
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
