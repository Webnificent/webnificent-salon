import { Logo } from "@/components/ui";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center bg-canvas px-4 py-10">
      <Logo />
      <div className="mt-8 w-full max-w-md">{children}</div>
    </div>
  );
}
