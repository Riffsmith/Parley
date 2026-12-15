export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string>;
  };
};

export function errorBody(
  code: string,
  message: string,
  fieldErrors?: Record<string, string>,
): ApiErrorBody {
  const error: ApiErrorBody["error"] = { code, message };
  if (fieldErrors && Object.keys(fieldErrors).length > 0) {
    error.fieldErrors = fieldErrors;
  }
  return { error };
}
