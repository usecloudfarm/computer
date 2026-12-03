import { redirect } from "next/navigation";

/** Settings always opens on a category rather than an empty right-hand pane. */
export default function Settings() {
  redirect("/settings/models");
}
