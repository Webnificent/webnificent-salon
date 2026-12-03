import { migrate } from "../scripts/migrate";

export default async function () {
  await migrate(process.env.TEST_DATABASE_URL ?? "postgres://wn_owner:wn_owner_dev@localhost:5432/webnificent_test");
}
