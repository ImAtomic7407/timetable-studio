import { useStore } from "./store/store";
import { Shell } from "./shell/Shell";
import { SignIn } from "./features/auth/SignIn";
import { ForcePassword } from "./features/auth/ForcePassword";
import { TeacherApp } from "./features/teacherApp/TeacherApp";
import { StudentView } from "./features/studentView/StudentView";
import { StudentApp } from "./features/studentApp/StudentApp";
import { Boot, BootFade } from "./ui/Boot";
import { Wording } from "./features/wording/Wording";
import { finishWithDate } from "./native/phoneVault";

export default function App() {
  const { ready, currentUser, effectiveUser } = useStore();

  if (!ready) return <><Boot /><Wording /></>;
  let screen;
  if (!currentUser) screen = <SignIn />;
  else if (currentUser.mustChangePassword) screen = <ForcePassword />;
  // Teachers get their own app, built around today; a dev viewing as one sees the same.
  else if (effectiveUser?.role === "teacher") screen = <TeacherApp />;
  // Students get their own page: their day, attendance, homework, notices and material.
  else if (currentUser.roleKey === "student") screen = <StudentApp onBirthDateGiven={(d) => void finishWithDate(d).catch(() => {})} />;
  else screen = <Shell />;
  return <>{screen}<StudentView /><BootFade /><Wording /></>;
}
