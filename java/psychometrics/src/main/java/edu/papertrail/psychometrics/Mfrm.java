package edu.papertrail.psychometrics;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Many-Facet Rasch Model with Sinkhorn-Knopp transport drift, mirroring
 * python/ai_backend/assessment_models.py.
 */
public final class Mfrm {
    private Mfrm() {}

    public record FacetRecord(String student, String task, String rater, double score, double maxScore) {
        public FacetRecord(String student, String task, String rater, double score) {
            this(student, task, rater, score, 1.0);
        }
    }

    public record MfrmResult(
            Map<String, Double> abilities,
            Map<String, Double> difficulties,
            Map<String, Double> severities,
            Map<String, double[]> raterFit,
            int iterations,
            double logLikelihood,
            boolean converged) {}

    public static MfrmResult calibrate(List<FacetRecord> records) {
        return calibrate(records, 25, 0.35, 1e-8);
    }

    public static MfrmResult calibrate(List<FacetRecord> records, int iterations, double step, double tolerance) {
        List<FacetRecord> clean = new ArrayList<>();
        for (FacetRecord record : records) {
            if (record.maxScore() > 0) {
                clean.add(record);
            }
        }
        TreeSet<String> students = new TreeSet<>();
        TreeSet<String> tasks = new TreeSet<>();
        TreeSet<String> raters = new TreeSet<>();
        for (FacetRecord record : clean) {
            students.add(record.student());
            tasks.add(record.task());
            raters.add(record.rater());
        }
        Map<String, Double> ability = new TreeMap<>();
        Map<String, Double> difficulty = new TreeMap<>();
        Map<String, Double> severity = new TreeMap<>();
        for (String key : students) {
            ability.put(key, 0.0);
        }
        for (String key : tasks) {
            difficulty.put(key, 0.0);
        }
        for (String key : raters) {
            severity.put(key, 0.0);
        }
        if (clean.isEmpty()) {
            return new MfrmResult(ability, difficulty, severity, Map.of(), 0, 0.0, true);
        }

        double logLikelihood = 0;
        boolean converged = false;
        int completed = 0;
        for (int iteration = 0; iteration < Math.max(1, iterations); iteration++) {
            completed = iteration + 1;
            Map<String, Double> gradAbility = zeroed(students);
            Map<String, Double> gradDifficulty = zeroed(tasks);
            Map<String, Double> gradSeverity = zeroed(raters);
            Map<String, double[]> observed = new TreeMap<>();
            Map<String, double[]> expected = new TreeMap<>();
            for (String key : raters) {
                observed.put(key, new double[2]);
                expected.put(key, new double[2]);
            }
            logLikelihood = 0;
            for (FacetRecord record : clean) {
                double u = clamp(record.score() / record.maxScore(), 0, 1);
                double eta = ability.get(record.student()) - difficulty.get(record.task()) - severity.get(record.rater());
                double p = clamp(Irt.logistic(eta), 1e-9, 1 - 1e-9);
                logLikelihood += u * Math.log(p) + (1 - u) * Math.log(1 - p);
                double residual = u - p;
                gradAbility.merge(record.student(), residual, Double::sum);
                gradDifficulty.merge(record.task(), -residual, Double::sum);
                gradSeverity.merge(record.rater(), -residual, Double::sum);
                observed.get(record.rater())[1] += u;
                observed.get(record.rater())[0] += 1 - u;
                expected.get(record.rater())[1] += p;
                expected.get(record.rater())[0] += 1 - p;
            }

            double maxChange = 0;
            for (String key : students) {
                ability.put(key, ability.get(key) + step * gradAbility.get(key) / Math.max(1, count(clean, key, Facet.STUDENT)));
            }
            for (String key : tasks) {
                difficulty.put(key, difficulty.get(key) + step * gradDifficulty.get(key) / Math.max(1, count(clean, key, Facet.TASK)));
            }
            for (String key : raters) {
                severity.put(key, severity.get(key) + step * gradSeverity.get(key) / Math.max(1, count(clean, key, Facet.RATER)));
                double shift = sinkhornShift(observed.get(key), expected.get(key));
                severity.put(key, severity.get(key) + step * shift);
                maxChange = Math.max(maxChange, Math.abs(step * shift));
            }
            double mean = severity.values().stream().mapToDouble(Double::doubleValue).average().orElse(0);
            for (String key : raters) {
                severity.put(key, severity.get(key) - mean);
            }
            if (maxChange < tolerance) {
                converged = true;
                break;
            }
        }

        Map<String, double[]> raterFit = new LinkedHashMap<>();
        for (String key : raters) {
            double outfitTotal = 0;
            double infitNumerator = 0;
            double infitDenominator = 0;
            int n = 0;
            for (FacetRecord record : clean) {
                if (!record.rater().equals(key)) {
                    continue;
                }
                double u = clamp(record.score() / record.maxScore(), 0, 1);
                double p = clamp(Irt.logistic(ability.get(record.student()) - difficulty.get(record.task()) - severity.get(key)), 1e-9, 1 - 1e-9);
                double variance = p * (1 - p);
                outfitTotal += (u - p) * (u - p) / variance;
                infitNumerator += (u - p) * (u - p);
                infitDenominator += variance;
                n++;
            }
            raterFit.put(key, new double[]{
                n > 0 ? jsRound(outfitTotal / n, 4) : 0,
                infitDenominator > 0 ? jsRound(infitNumerator / infitDenominator, 4) : 0,
                jsRound(severity.get(key), 6),
            });
        }

        Map<String, Double> roundedAbility = new TreeMap<>();
        Map<String, Double> roundedDifficulty = new TreeMap<>();
        Map<String, Double> roundedSeverity = new TreeMap<>();
        for (String key : students) {
            roundedAbility.put(key, jsRound(ability.get(key), 6));
        }
        for (String key : tasks) {
            roundedDifficulty.put(key, jsRound(difficulty.get(key), 6));
        }
        for (String key : raters) {
            roundedSeverity.put(key, jsRound(severity.get(key), 6));
        }
        return new MfrmResult(roundedAbility, roundedDifficulty, roundedSeverity, raterFit, completed, jsRound(logLikelihood, 6), converged);
    }

    private enum Facet { STUDENT, TASK, RATER }

    private static int count(List<FacetRecord> records, String key, Facet facet) {
        int total = 0;
        for (FacetRecord record : records) {
            String value = facet == Facet.STUDENT ? record.student() : facet == Facet.TASK ? record.task() : record.rater();
            if (value.equals(key)) {
                total++;
            }
        }
        return total;
    }

    private static Map<String, Double> zeroed(TreeSet<String> keys) {
        Map<String, Double> map = new TreeMap<>();
        for (String key : keys) {
            map.put(key, 0.0);
        }
        return map;
    }

    private static double sinkhornShift(double[] observed, double[] expected) {
        int n = Math.min(observed.length, expected.length);
        if (n < 2) {
            return 0;
        }
        double observedTotal = 0;
        double expectedTotal = 0;
        for (int i = 0; i < n; i++) {
            observedTotal += observed[i];
            expectedTotal += expected[i];
        }
        if (observedTotal <= 0 || expectedTotal <= 0) {
            return 0;
        }
        double[][] kernel = new double[n][n];
        for (int i = 0; i < n; i++) {
            for (int j = 0; j < n; j++) {
                kernel[i][j] = Math.exp(-((i - j) * (i - j)) / 0.5);
            }
        }
        double[] u = new double[n];
        double[] v = new double[n];
        java.util.Arrays.fill(u, 1);
        java.util.Arrays.fill(v, 1);
        for (int iteration = 0; iteration < 60; iteration++) {
            for (int i = 0; i < n; i++) {
                double denominator = 0;
                for (int j = 0; j < n; j++) {
                    denominator += kernel[i][j] * v[j];
                }
                u[i] = denominator > 0 ? observed[i] / observedTotal / denominator : 0;
            }
            for (int j = 0; j < n; j++) {
                double denominator = 0;
                for (int i = 0; i < n; i++) {
                    denominator += kernel[i][j] * u[i];
                }
                v[j] = denominator > 0 ? expected[j] / expectedTotal / denominator : 0;
            }
        }
        double shift = 0;
        for (int i = 0; i < n; i++) {
            for (int j = 0; j < n; j++) {
                shift += u[i] * kernel[i][j] * v[j] * (j - i);
            }
        }
        return shift;
    }

    private static double clamp(double value, double min, double max) {
        return Math.min(max, Math.max(min, value));
    }

    private static double jsRound(double value, int places) {
        double factor = Math.pow(10, places);
        return Math.floor(value * factor + 0.5) / factor;
    }
}
