package edu.papertrail.psychometrics;

/**
 * IRT and MIRT math mirroring src/lib/psychometrics/advancedPsychometrics.ts.
 *
 * <p>The MIRT estimator is a Newton-Raphson MAP with the exact observed
 * Hessian and the expected Fisher information matrix.
 */
public final class Irt {
    public static final double D = 1.702;

    private Irt() {}

    public static double logistic(double x) {
        return 1.0 / (1.0 + Math.exp(-x));
    }

    public static double probability1Pl(double theta, double b) {
        return logistic(theta - b);
    }

    public static double probability2Pl(double theta, double a, double b) {
        return logistic(D * a * (theta - b));
    }

    public static double probability3Pl(double theta, double a, double b, double c) {
        double guessing = Math.min(0.499, Math.max(0.0, c));
        return guessing + (1 - guessing) * logistic(D * a * (theta - b));
    }

    public static double itemInformation(double theta, double a, double b, double c) {
        double guessing = Math.min(0.499, Math.max(0.0, c));
        double s = logistic(D * a * (theta - b));
        double p = guessing + (1 - guessing) * s;
        double q = 1 - p;
        if (p <= 0 || q <= 0) {
            return 0;
        }
        double dp = (1 - guessing) * D * a * s * (1 - s);
        return dp * dp / (p * q);
    }

    /** MAP estimate, posterior standard errors and the Fisher information. */
    public record MirtResult(
            double[] theta,
            double[] standardErrors,
            double[][] fisherInformation,
            int iterations,
            boolean converged,
            double posteriorLogLikelihood) {}

    public static MirtResult mirtAbilityMap(
            double[][] discriminations,
            double[] intercepts,
            double[] guesses,
            boolean[] correct,
            double[] priorMean,
            double[] priorPrecision) {
        int dims = priorMean.length;
        int items = discriminations.length;
        double[] theta = priorMean.clone();
        double[][] fisher = identity(dims);
        double posteriorLogLikelihood = 0;
        int iterations = 0;
        boolean converged = false;

        for (int iteration = 0; iteration < 60; iteration++) {
            iterations = iteration + 1;
            double[] gradient = new double[dims];
            double[][] hessian = new double[dims][dims];
            fisher = new double[dims][dims];
            double logPosterior = 0;

            for (int index = 0; index < dims; index++) {
                double diff = theta[index] - priorMean[index];
                gradient[index] -= priorPrecision[index] * diff;
                hessian[index][index] -= priorPrecision[index];
                logPosterior -= 0.5 * priorPrecision[index] * diff * diff;
            }

            for (int item = 0; item < items; item++) {
                double c = Math.min(0.499, Math.max(0.0, item(guesses, item)));
                double eta = -intercepts[item];
                for (int k = 0; k < dims; k++) {
                    eta += item(discriminations[item], k) * theta[k];
                }
                double s = logistic(eta);
                double sp = s * (1 - s);
                double spp = sp * (1 - 2 * s);
                double p = c + (1 - c) * s;
                double q = 1 - p;
                if (p <= 0 || q <= 0) {
                    continue;
                }
                double u = correct[item] ? 1 : 0;
                double dp = (1 - c) * sp;
                double dpp = (1 - c) * spp;
                logPosterior += u * Math.log(p) + (1 - u) * Math.log(q);
                double gradCoefficient = dp * (u - p) / (p * q);
                double hessCoefficient = dpp * (u - p) / (p * q) - dp * dp * (p * q + (u - p) * (q - p)) / ((p * q) * (p * q));
                double fisherCoefficient = dp * dp / (p * q);
                for (int row = 0; row < dims; row++) {
                    double aRow = item(discriminations[item], row);
                    gradient[row] += gradCoefficient * aRow;
                    for (int column = 0; column < dims; column++) {
                        double aColumn = item(discriminations[item], column);
                        hessian[row][column] += hessCoefficient * aRow * aColumn;
                        fisher[row][column] += fisherCoefficient * aRow * aColumn;
                    }
                }
            }

            double[] step = solve(hessian, gradient);
            if (step == null) {
                break;
            }
            double maxStep = 0;
            for (int k = 0; k < dims; k++) {
                theta[k] -= step[k];
                maxStep = Math.max(maxStep, Math.abs(step[k]));
            }
            posteriorLogLikelihood = logPosterior;
            if (maxStep < 1e-9) {
                converged = true;
                break;
            }
        }

        double[][] observed = new double[dims][dims];
        for (int row = 0; row < dims; row++) {
            for (int column = 0; column < dims; column++) {
                observed[row][column] = -hessianEntry(theta, discriminations, intercepts, guesses, correct, priorPrecision, row, column);
            }
        }
        double[][] covariance = invert(observed);
        double[] standardErrors = new double[dims];
        for (int index = 0; index < dims; index++) {
            standardErrors[index] = covariance == null ? Double.POSITIVE_INFINITY : Math.sqrt(Math.max(0, covariance[index][index]));
        }
        return new MirtResult(theta, standardErrors, fisher, iterations, converged, posteriorLogLikelihood);
    }

    private static double hessianEntry(
            double[] theta,
            double[][] discriminations,
            double[] intercepts,
            double[] guesses,
            boolean[] correct,
            double[] priorPrecision,
            int row,
            int column) {
        int dims = theta.length;
        double value = row == column ? -priorPrecision[row] : 0;
        for (int item = 0; item < discriminations.length; item++) {
            double c = Math.min(0.499, Math.max(0.0, item(guesses, item)));
            double eta = -intercepts[item];
            for (int k = 0; k < dims; k++) {
                eta += item(discriminations[item], k) * theta[k];
            }
            double s = logistic(eta);
            double sp = s * (1 - s);
            double spp = sp * (1 - 2 * s);
            double p = c + (1 - c) * s;
            double q = 1 - p;
            if (p <= 0 || q <= 0) {
                continue;
            }
            double u = correct[item] ? 1 : 0;
            double dp = (1 - c) * sp;
            double dpp = (1 - c) * spp;
            double hessCoefficient = dpp * (u - p) / (p * q) - dp * dp * (p * q + (u - p) * (q - p)) / ((p * q) * (p * q));
            value += hessCoefficient * item(discriminations[item], row) * item(discriminations[item], column);
        }
        return value;
    }

    private static double item(double[] values, int index) {
        return index < values.length ? values[index] : 0;
    }

    private static double[][] identity(int size) {
        double[][] matrix = new double[size][size];
        for (int index = 0; index < size; index++) {
            matrix[index][index] = 1;
        }
        return matrix;
    }

    private static double[] solve(double[][] matrix, double[] rhs) {
        int n = rhs.length;
        double[][] a = new double[n][n];
        for (int row = 0; row < n; row++) {
            a[row] = matrix[row].clone();
        }
        double[] b = rhs.clone();
        for (int column = 0; column < n; column++) {
            int pivot = column;
            for (int row = column + 1; row < n; row++) {
                if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) {
                    pivot = row;
                }
            }
            if (Math.abs(a[pivot][column]) < 1e-12) {
                return null;
            }
            if (pivot != column) {
                double[] swapRow = a[pivot];
                a[pivot] = a[column];
                a[column] = swapRow;
                double swapValue = b[pivot];
                b[pivot] = b[column];
                b[column] = swapValue;
            }
            for (int row = column + 1; row < n; row++) {
                double factor = a[row][column] / a[column][column];
                if (factor == 0) {
                    continue;
                }
                for (int k = column; k < n; k++) {
                    a[row][k] -= factor * a[column][k];
                }
                b[row] -= factor * b[column];
            }
        }
        double[] x = new double[n];
        for (int row = n - 1; row >= 0; row--) {
            double total = b[row];
            for (int k = row + 1; k < n; k++) {
                total -= a[row][k] * x[k];
            }
            x[row] = total / a[row][row];
        }
        return x;
    }

    private static double[][] invert(double[][] matrix) {
        int n = matrix.length;
        double[][] a = new double[n][2 * n];
        for (int row = 0; row < n; row++) {
            for (int column = 0; column < n; column++) {
                a[row][column] = matrix[row][column];
            }
            a[row][n + row] = 1;
        }
        for (int column = 0; column < n; column++) {
            int pivot = column;
            for (int row = column + 1; row < n; row++) {
                if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) {
                    pivot = row;
                }
            }
            if (Math.abs(a[pivot][column]) < 1e-12) {
                return null;
            }
            if (pivot != column) {
                double[] swap = a[pivot];
                a[pivot] = a[column];
                a[column] = swap;
            }
            double lead = a[column][column];
            for (int k = 0; k < 2 * n; k++) {
                a[column][k] /= lead;
            }
            for (int row = 0; row < n; row++) {
                if (row == column) {
                    continue;
                }
                double factor = a[row][column];
                if (factor == 0) {
                    continue;
                }
                for (int k = 0; k < 2 * n; k++) {
                    a[row][k] -= factor * a[column][k];
                }
            }
        }
        double[][] inverse = new double[n][n];
        for (int row = 0; row < n; row++) {
            for (int column = 0; column < n; column++) {
                inverse[row][column] = a[row][n + column];
            }
        }
        return inverse;
    }
}
