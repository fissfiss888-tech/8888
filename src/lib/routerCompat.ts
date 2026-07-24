import {
  useLocation as useTanStackLocation,
  useNavigate as useTanStackNavigate,
} from "@tanstack/react-router";

export const useNavigate = () => {
  const navigate = useTanStackNavigate();

  return (to: string | number) => {
    if (typeof to === "number") {
      if (typeof window !== "undefined") window.history.go(to);
      return;
    }

    void navigate({ to });
  };
};

export const useLocation = () => useTanStackLocation();
