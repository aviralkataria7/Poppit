import { PoppitLoader } from '@/components/brand/poppit-loader';

// Shown automatically while any page in the app is loading.
export default function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <PoppitLoader size={112} showLabel />
    </div>
  );
}
