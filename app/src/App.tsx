import { useStore } from "./store/store";
import { Shell } from "./shell/Shell";
import { SignIn } from "./features/auth/SignIn";
import { ForcePassword } from "./features/auth/ForcePassword";
import { TeacherApp } from "./features/teacherApp/TeacherApp";
import { Boot, BootFade } from "./ui/Boot";

export default function App() {
  const { ready, currentUser, effectiveUser } = useStore();

  if (!ready) return <Boot />;
  let screen;
  if (!currentUser) screen = <SignIn />;
  else if (currentUser.mustChangePassword) screen = <ForcePassword />;
  // Teachers get their own app, built around today; a dev viewing as one sees the same.
  else if (effectiveUser?.role === "teacher") screen = <TeacherApp />;
  else screen = <Shell />;
  return <>{screen}<BootFade /></>;
}
