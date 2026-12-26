import { useId, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, HardDrive, IndianRupee } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { emptyDetails, type Company, type Details, type ScreenProps } from "./books";
import { Brand, Initial, labelClass, textBox } from "./Common";
import "./onboarding.css";

type SaveProps = Pick<ScreenProps, "save" | "busy">;
type Profile = Details & { prefix: string };
type Issues = Partial<Record<keyof Profile, string>>;

function focusReview(node: HTMLHeadingElement | null) {
  node?.focus();
}

function validate(profile: Profile): Issues {
  const issues: Issues = {};
  if (!profile.name) issues.name = "Enter your business name.";
  if (profile.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))
    issues.email = "Enter an email such as name@example.com.";
  if (profile.phone && !/^\+?[\d ().-]+$/.test(profile.phone))
    issues.phone = "Use digits, spaces, brackets, dots or dashes, with an optional + at the start.";
  else if (profile.phone && profile.phone.replace(/\D/g, "").length < 6)
    issues.phone = "Enter a phone number with at least 6 digits.";
  if (profile.taxId && !/^[A-Z0-9]{15}$/.test(profile.taxId))
    issues.taxId = "Enter 15 letters or digits, or leave GSTIN blank.";
  if (!/^[A-Za-z0-9/-]{1,10}$/.test(profile.prefix))
    issues.prefix = "Use 1–10 letters, digits, slashes or hyphens.";
  return issues;
}

const fields = [
  {
    name: "name",
    title: "Business name",
    placeholder: "Name as shown on invoices",
    max: 160,
    autoComplete: "organization",
  },
  {
    name: "email",
    title: "Email",
    placeholder: "accounts@example.com",
    max: 254,
    autoComplete: "email",
  },
  { name: "phone", title: "Phone", placeholder: "+91 98765 43210", max: 50, autoComplete: "tel" },
  {
    name: "address",
    title: "Billing address",
    placeholder: "Street, city, state and PIN code",
    max: 2000,
    autoComplete: "street-address",
  },
  {
    name: "taxId",
    title: "GSTIN",
    placeholder: "15 characters, if registered",
    max: 15,
    autoComplete: "off",
  },
  { name: "prefix", title: "Invoice prefix", placeholder: "INV", max: 10, autoComplete: "off" },
] as const;

function Review({ profile }: { profile: Profile }) {
  return (
    <div className="company-review">
      <div className="flex items-center gap-3">
        <Initial name={profile.name} />
        <strong dir="auto" className="text-base font-semibold wrap-anywhere">
          {profile.name}
        </strong>
      </div>
      <dl>
        {fields.map(
          ({ name, title }) =>
            name !== "name" && (
              <div key={name}>
                <dt>{title}</dt>
                <dd dir="auto">{profile[name] || <span>Not provided</span>}</dd>
              </div>
            ),
        )}
        <div>
          <dt>First invoice</dt>
          <dd>{profile.prefix}-00001</dd>
        </div>
      </dl>
    </div>
  );
}

function BusinessForm({
  save,
  busy,
  company,
  done,
  first = false,
}: SaveProps & { company?: Company; done?: () => void; first?: boolean }) {
  const id = useId();
  const [profile, setProfile] = useState<Profile>(() => {
    const { name, address, email, phone, taxId } = company ?? emptyDetails;
    return { name, address, email, phone, taxId, prefix: company?.prefix ?? "INV" };
  });
  const [review, setReview] = useState(false);
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const clean = { ...profile };
    for (const { name } of fields) clean[name] = clean[name].trim();
    clean.taxId = clean.taxId.toUpperCase();
    const errors = validate(clean);
    setIssues(errors);
    const invalid = fields.find(({ name }) => errors[name]);
    if (invalid) {
      const input = event.currentTarget.elements.namedItem(invalid.name);
      if (input instanceof HTMLElement) input.focus();
      return;
    }
    setProfile(clean);
    if (!company && !review) {
      setReview(true);
      return;
    }
    const { prefix, ...details } = clean;
    try {
      await save({ type: company ? "updateCompany" : "createCompany", details, prefix });
      done?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save the company. Please try again.",
      );
    }
  }

  return (
    <form className="company-form" onSubmit={submit} noValidate aria-busy={busy}>
      {!company && (
        <div className="company-step">
          <ol aria-label="Company setup">
            <li aria-current={!review ? "step" : undefined}>
              <span>{review ? <Check size={13} /> : 1}</span> Details
            </li>
            <li aria-current={review ? "step" : undefined}>
              <span>2</span> Review
            </li>
          </ol>
          {review ? (
            <h2 tabIndex={-1} ref={focusReview}>
              Review your company
            </h2>
          ) : first ? (
            <h2>Business details</h2>
          ) : null}
          <p>
            {review
              ? "Check what will appear on invoices. You can update these details in Settings."
              : first
                ? "Enter your business name as it should appear on invoices."
                : "This company will have its own books, contacts and invoice numbers."}
          </p>
        </div>
      )}
      {review ? (
        <Review profile={profile} />
      ) : (
        <div className="company-fields">
          {fields.map(({ name, title, placeholder, max, autoComplete }) => {
            const required = name === "name" || name === "prefix";
            const errorId = id + "-" + name;
            const props = {
              name,
              required,
              autoComplete,
              placeholder,
              maxLength: max,
              value: profile[name],
              disabled: busy,
              "aria-invalid": !!issues[name],
              "aria-describedby": issues[name] ? errorId : undefined,
              onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                setProfile({ ...profile, [name]: event.target.value });
                if (issues[name]) setIssues({ ...issues, [name]: "" });
                setError("");
              },
            };
            return (
              <label key={name} className={labelClass} data-field={name}>
                <span>
                  {title} {!required && <small>Optional</small>}
                </span>
                {name === "address" ? (
                  <textarea {...props} className={textBox} rows={2} dir="auto" />
                ) : (
                  <Input
                    {...props}
                    nativeInput
                    size="lg"
                    autoFocus={!company && name === "name"}
                    type={name === "email" ? "email" : name === "phone" ? "tel" : "text"}
                  />
                )}
                {issues[name] ? (
                  <span className="company-issue" id={errorId}>
                    {issues[name]}
                  </span>
                ) : name === "prefix" && profile.prefix.trim() ? (
                  <small>
                    {company ? "Example" : "First invoice"} · {profile.prefix.trim()}-00001
                  </small>
                ) : null}
              </label>
            );
          })}
        </div>
      )}
      {error && (
        <p role="alert" className="company-issue">
          {error}
        </p>
      )}
      <footer className="flex flex-wrap items-center justify-end gap-2">
        {review && (
          <Button
            variant="ghost-muted"
            disabled={busy}
            onClick={() => {
              setError("");
              setReview(false);
            }}
          >
            <ArrowLeft /> Edit details
          </Button>
        )}
        <Button key={review ? "create" : "edit"} type="submit" size="lg" disabled={busy}>
          {company ? (
            busy ? (
              "Saving…"
            ) : (
              "Save changes"
            )
          ) : review ? (
            busy ? (
              "Creating…"
            ) : (
              "Create company"
            )
          ) : (
            <>
              Review details <ArrowRight />
            </>
          )}
        </Button>
      </footer>
    </form>
  );
}

export function CompanyForm(props: SaveProps & { company?: Company; done: () => void }) {
  return <BusinessForm {...props} />;
}

export function Welcome(props: SaveProps) {
  return (
    <main className="company-welcome">
      <div className="company-welcome-card">
        <div className="company-intro">
          <Brand />
          <div>
            <h1>Create your company</h1>
            <p>
              Keep invoices, contacts and accounts together. Each business gets its own set of
              books.
            </p>
          </div>
          <ul>
            <li>
              <IndianRupee /> Indian rupee (INR)
            </li>
            <li>
              <CalendarDays /> April–March financial year
            </li>
            <li>
              <HardDrive /> Books and backups on this PC
            </li>
          </ul>
        </div>
        <BusinessForm {...props} first />
      </div>
    </main>
  );
}
