import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/states")({
  component: StatesLayout,
});

function StatesLayout() {
  return <Outlet />;
}
