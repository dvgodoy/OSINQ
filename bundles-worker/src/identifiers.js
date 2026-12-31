export const ZENODO_ORIGINS = {
  sandbox: "https://sandbox.zenodo.org",
  production: "https://zenodo.org",
};

export function doiKey(input) {
  let value = String(input).trim();
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(value)) {
    try {
      value = decodeURIComponent(new URL(value).pathname.slice(1));
    } catch {
      return null;
    }
  } else {
    value = value.replace(/^doi:\s*/i, "");
  }
  if (!/^10\.\d+(?:\.\d+)*\/\S+$/u.test(value) || value.length > 512) return null;
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function doiUrl(doi) {
  return "https://doi.org/" + doi.split("/").map(encodeURIComponent).join("/");
}
